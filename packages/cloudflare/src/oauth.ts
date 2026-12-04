import {AuthorizationError, CimdFetchError, OAuthProvider, insufficientScope} from "@cloudflare/workers-oauth-provider";
import type {ConsentDescription, OAuthHelpers, OAuthResourceContext} from "@cloudflare/workers-oauth-provider";
import type {ProvisionEnv} from "./auth/provision";
import {mcpHandler} from "./mcp";
import {resolvePrincipal} from "./principal";
import type {DevEnv, SessionReader} from "./principal";

const READ_SCOPE = "mcp:read";
const WRITE_SCOPE = "mcp:write";
const OFFLINE_SCOPE = "offline_access";

/** What a grant stores: the OutlineDB user whose Durable Object the token reads and writes. */
interface McpProps
{
	userId: string;
}

/** The Worker's bindings plus `OAUTH_KV`, the library's storage, which the Worker builds over the OAUTH_STORE Durable Object. */
type OAuthEnv = Env &
	DevEnv &
	ProvisionEnv &
	{
		OAUTH_KV: KVNamespace;
	};

const escapeHtml = (value: string): string => value.replaceAll(/[&<>"']/gu, (char) => `&#${char.codePointAt(0)};`);

/** `value` when it is an https URL, which is all the page loads or links from client metadata. */
function httpsUrl(value: string | undefined): string | undefined
{
	return value?.startsWith("https://") ? value : undefined;
}

// Matches the /login card (packages/web/src/client/auth/auth.css); this page is served by the Worker, not the SPA.
const consentStyle = `*{box-sizing:border-box}
body{margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px 16px;background:#f4f5f7;color:#2a3135;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:100%;max-width:380px;padding:32px 28px;border-radius:12px;background:#fff;box-shadow:0 1px 3px rgb(0 0 0/12%)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:20px;font-size:22px;font-weight:700;letter-spacing:-.01em}
.brand-logo,.client-logo{width:32px;height:32px;border-radius:8px}
.client{display:flex;align-items:center;gap:10px}
h1{margin:0 0 16px;font-size:17px;font-weight:600}
p{margin:0 0 14px;font-size:14px}
a{color:#3a8cc7}
.muted{color:#6b757c}
.warn{padding:10px 12px;border-radius:6px;background:#fff4e5;color:#7a4b00}
form{display:flex;flex-direction:column;gap:10px;margin-top:20px}
button{font:inherit;cursor:pointer}
.allow{padding:10px;border:none;border-radius:6px;background:#2a3135;color:#fff;font-weight:600}
.deny{padding:9px;border:1px solid #cfd4d9;border-radius:6px;background:transparent;color:inherit}
.link{align-self:center;padding:0;border:none;background:none;color:#3a8cc7;font-size:14px}
@media (prefers-color-scheme:dark){body{background:#1c1f22;color:#e4e6e8}main{background:#262a2e;box-shadow:none}.muted{color:#9aa3aa}.warn{background:#3a2e1a;color:#ffd08a}.allow{background:#e4e6e8;color:#1c1f22}.deny{border-color:#454b51}}`;

function consentPage(details: ConsentDescription, handle: string, email: string): string
{
	const name = escapeHtml(details.clientName);
	const homepage = httpsUrl(details.clientUri);
	const linkedName = homepage ? `<a href="${escapeHtml(homepage)}" rel="noopener noreferrer">${name}</a>` : name;
	const logo = httpsUrl(details.logoUri);
	const clientLogo = logo ? `<img class="client-logo" src="${escapeHtml(logo)}" alt="">` : "";
	const origin = details.clientDomain
		? `<p>${name} is published by <strong>${escapeHtml(details.clientDomain)}</strong>.</p>`
		: '<p class="warn">This app registered itself; its name is not verified.</p>';
	const loopback = details.redirectIsLoopback
		? '<p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>'
		: "";
	const write = details.scope.includes(WRITE_SCOPE) || !details.scope.includes(READ_SCOPE);
	const access = write
		? '<button class="allow" name="access" value="write">Allow</button>'
		: '<button class="allow" name="access" value="read">Allow</button>';
	const other = write
		? '<button class="link" name="access" value="read">Read only</button>'
		: '<button class="link" name="access" value="write">Read and write</button>';
	const summary = write ? "search, read, create, edit, move and delete nodes in" : "search and read";
	return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect ${name} to OutlineDB</title>
<style>${consentStyle}</style>
<main>
<div class="brand"><img class="brand-logo" src="/favicon.png" alt=""> OutlineDB</div>
<h1 class="client">${clientLogo}<span>${linkedName} wants to access your outline</span></h1>
<p>It will be able to ${summary} your outline, acting as <strong>${escapeHtml(email)}</strong>.</p>
${origin}
${loopback}
<p class="muted">Access goes to ${escapeHtml(details.redirectHost)}.</p>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
${access}
<button class="deny" name="decision" value="deny">Cancel</button>
${other}
</form>
</main>`;
}

/** The scopes a consent form grants: read-only, or read and write. */
function grantedScopes(form: FormData): string[]
{
	return form.get("access") === "write" ? [READ_SCOPE, WRITE_SCOPE] : [READ_SCOPE];
}

/**
 * The key that signs remembered approvals, derived from `BETTER_AUTH_SECRET` so it needs no secret of its own; undefined
 * (consent is then asked every time) while that secret is unset.
 */
async function consentSecret(authSecret: string | undefined): Promise<string | undefined>
{
	if (!authSecret)
	{
		return undefined;
	}
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(authSecret),
		{
			name: "HMAC",
			hash: "SHA-256",
		},
		false,
		["sign"],
	);
	const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode("oauth-consent-approvals")));
	return [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function textResponse(message: string, status: number): Response
{
	return new Response(
		message,
		{
			status,
			headers:
			{
				"content-type": "text/plain; charset=utf-8",
			},
		},
	);
}

async function authorizeSteps(
	request: Request,
	oauth: OAuthHelpers,
	user:
	{
		userId: string;
		email: string;
	},
	secret: string | undefined,
): Promise<Response>
{
	const remember =
		secret === undefined
			? undefined
			:
				{
					secret,
					subject: user.userId,
				};
	if (request.method === "GET")
	{
		const authRequest = await oauth.parseAuthRequest(request);
		// The page never grants offline_access (refresh tokens come anyway), so a remembered approval is checked without it.
		const covered =
		{
			...authRequest,
			scope: authRequest.scope.filter((scope) => scope !== OFFLINE_SCOPE),
		};
		if (remember && (await oauth.isConsentRemembered(request, covered, remember)))
		{
			const {redirectTo} = await oauth.completeAuthorization(
				{
					request: covered,
					userId: user.userId,
					metadata: {},
					scope: covered.scope,
					props:
					{
						userId: user.userId,
					} satisfies McpProps,
				},
			);
			return Response.redirect(redirectTo, 302);
		}
		const details = await oauth.describeConsent(authRequest);
		const consent = await oauth.beginConsent(authRequest);
		consent.headers.set("content-type", "text/html; charset=utf-8");
		return new Response(
			consentPage(details, consent.handle, user.email),
			{
				headers: consent.headers,
			},
		);
	}
	if (request.method !== "POST")
	{
		return textResponse("Method not allowed", 405);
	}
	const form = await request.formData();
	const handle = form.get("handle");
	if (typeof handle !== "string")
	{
		return textResponse("Missing consent handle", 400);
	}
	if (form.get("decision") === "deny" || !form.has("access"))
	{
		const denied = await oauth.denyConsent(request, handle);
		return new Response(
			null,
			{
				status: 302,
				headers: denied.headers,
			},
		);
	}
	const approved = await oauth.approveConsent(
		request,
		handle,
		{
			scope: grantedScopes(form),
			remember,
		},
	);
	const {redirectTo} = await oauth.completeAuthorization(
		{
			request: approved.request,
			userId: user.userId,
			metadata: {},
			scope: approved.request.scope,
			props:
			{
				userId: user.userId,
			} satisfies McpProps,
		},
	);
	approved.headers.set("location", redirectTo);
	return new Response(
		null,
		{
			status: 302,
			headers: approved.headers,
		},
	);
}

/** `/login`, coming back to this `/authorize` request (path and query) once signed in. */
function loginRedirect(request: Request): Response
{
	const url = new URL(request.url);
	const next = encodeURIComponent(`${url.pathname}${url.search}`);
	return new Response(
		null,
		{
			status: 302,
			headers:
			{
				location: `/login?next=${next}`,
			},
		},
	);
}

/**
 * The consent page at `/authorize`, for the signed-in OutlineDB user's Better Auth session. With no sign-in it sends the browser to `/login` and back; the grant acts as that
 * user. An approval is remembered for 30 days, so reconnecting the same client with no more scopes skips the page.
 */
export async function authorize(
	request: Request,
	env: OAuthEnv &
	{
		OAUTH_PROVIDER: OAuthHelpers;
		BETTER_AUTH_SECRET?: string;
	},
	auth: () => SessionReader | undefined,
): Promise<Response>
{
	const principal = await resolvePrincipal(
		request,
		{
			...env,
			DEV_IDENTITY: undefined,
		},
		auth,
	);
	// The dev identity is turned off above, so a principal here is a session user.
	if ("status" in principal || principal.kind === "dev")
	{
		return "status" in principal && principal.status === 403
			? textResponse("Forbidden", 403)
			: loginRedirect(request);
	}
	try
	{
		return await authorizeSteps(
			request,
			env.OAUTH_PROVIDER,
			{
				userId: principal.userId,
				email: principal.email,
			},
			await consentSecret(env.BETTER_AUTH_SECRET),
		);
	}
	catch (error)
	{
		if (error instanceof AuthorizationError && error.redirectTo)
		{
			return Response.redirect(error.redirectTo, 302);
		}
		if (error instanceof AuthorizationError)
		{
			return textResponse(error.description, 400);
		}
		if (error instanceof CimdFetchError)
		{
			return textResponse("This app could not be verified.", 400);
		}
		throw error;
	}
}

/** Whether `userId` is still a verified D1 user. */
async function isVerifiedUser(env: Pick<ProvisionEnv, "AUTH_DB">, userId: string): Promise<boolean>
{
	const row = await env.AUTH_DB.prepare('SELECT 1 AS ok FROM "user" WHERE id = ? AND emailVerified = 1')
		.bind(userId)
		.first<
		{
			ok: number;
		}>();
	return row !== null;
}

/**
 * `/mcp` behind a bearer token. The user is re-checked in D1 on every request, so deleting or unverifying them cuts
 * off live tokens; a token without `mcp:write` gets the read tools only.
 */
const mcpApiHandler =
{
	async fetch(request: Request, env: OAuthEnv, ctx: OAuthResourceContext<McpProps>): Promise<Response>
	{
		const {userId} = ctx.props;
		if (typeof userId !== "string" || !(await isVerifiedUser(env, userId)))
		{
			return textResponse("Forbidden", 403);
		}
		if (!ctx.auth.scope.includes(READ_SCOPE))
		{
			return insufficientScope(ctx.auth, [READ_SCOPE]);
		}
		return mcpHandler(
			request,
			userId,
			env,
			{
				readOnly: !ctx.auth.scope.includes(WRITE_SCOPE),
			},
		);
	},
};

const providers = new Map<string, OAuthProvider<OAuthEnv>>();

/**
 * The OAuth provider for one origin. The resource URL must equal what the user types into the connector, so it is
 * built from the request's origin rather than configured; each origin gets its own provider and its own tokens.
 */
export function oauthProviderFor(origin: string, defaultHandler: ExportedHandler<OAuthEnv>): OAuthProvider<OAuthEnv>
{
	let provider = providers.get(origin);
	if (!provider)
	{
		provider = new OAuthProvider<OAuthEnv>(
			{
				apiRoute: "/mcp",
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- OAuthProvider types its handler's ctx as a plain ExecutionContext, though it sets ctx.props and ctx.auth
				apiHandler: mcpApiHandler as unknown as ExportedHandler<OAuthEnv> &
					Pick<Required<ExportedHandler<OAuthEnv>>, "fetch">,
				defaultHandler,
				authorizeEndpoint: "/authorize",
				tokenEndpoint: "/oauth/token",
				clientRegistrationEndpoint: "/oauth/register",
				scopesSupported: [READ_SCOPE, WRITE_SCOPE, OFFLINE_SCOPE],
				// Published as /mcp's scopes_supported, which MCP clients such as Claude Code request as-is. Listing write here makes the consent page default to read and write (with a Read only choice); listing only read left every client without the write tools. A token needs only mcp:read to connect.
				requiredScopes: [READ_SCOPE, WRITE_SCOPE],
				resourceMetadata:
				{
					resource: `${origin}/mcp`,
					authorization_servers: [origin],
					resource_name: "OutlineDB",
				},
				clientIdMetadataDocumentEnabled: true,
			},
		);
		providers.set(origin, provider);
	}
	return provider;
}
