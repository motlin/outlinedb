import type {Miniflare} from "miniflare";
import {origin} from "./auth-harness";

export const callback = "https://claude.ai/api/mcp/auth_callback";

const mcpHeaders =
{
	"content-type": "application/json",
	accept: "application/json, text/event-stream",
	"mcp-protocol-version": "2025-06-18",
};

function base64url(bytes: Uint8Array): string
{
	return btoa(String.fromCodePoint(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/u, "");
}

function stringField(value: unknown, key: string): string | undefined
{
	if (typeof value !== "object" || value === null)
	{
		return undefined;
	}
	const field: unknown = Reflect.get(value, key);
	return typeof field === "string" ? field : undefined;
}

async function readBody(response: {text(): Promise<string>}): Promise<unknown>
{
	const body: unknown = JSON.parse(await response.text());
	return body;
}

/** Register a public client the way claude.ai does when the server offers dynamic registration, plus any extra metadata. */
export async function registerClient(mf: Miniflare, metadata: Record<string, string> = {}): Promise<string>
{
	const response = await mf.dispatchFetch(
		`${origin}/oauth/register`,
		{
			method: "POST",
			headers:
			{
				"content-type": "application/json",
			},
			body: JSON.stringify(
				{
					client_name: "Claude",
					redirect_uris: [callback],
					token_endpoint_auth_method: "none",
					grant_types: ["authorization_code", "refresh_token"],
					response_types: ["code"],
					...metadata,
				},
			),
		},
	);
	if (response.status !== 201)
	{
		throw new Error(`register: ${response.status} ${await response.text()}`);
	}
	return stringField(await readBody(response), "client_id") ?? "";
}

export interface ConsentPage
{
	status: number;
	/** Where `/authorize` redirected, or null when it answered itself. */
	location: string | null;
	/** The signed-in user's session Cookie header, sent with every `/authorize` request. */
	session: string;
	html: string;
	handle: string;
	cookie: string;
	verifier: string;
	clientId: string;
}

/**
 * Start an authorization with PKCE as the user whose session Cookie header is `session` (empty for none), and return
 * the consent page with its form handle and binding cookie.
 */
export async function openConsent(
	mf: Miniflare,
	session: string,
	scope = "mcp:read mcp:write offline_access",
	clientId?: string,
): Promise<ConsentPage>
{
	const client = clientId ?? (await registerClient(mf));
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const challenge = base64url(
		new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
	);
	const query = new URLSearchParams(
		{
			response_type: "code",
			client_id: client,
			redirect_uri: callback,
			scope,
			state: "state-1",
			code_challenge: challenge,
			code_challenge_method: "S256",
			resource: `${origin}/mcp`,
		},
	);
	const response = await mf.dispatchFetch(
		`${origin}/authorize?${query}`,
		{
			redirect: "manual",
			headers:
				session === ""
					? {}
					:
						{
							cookie: session,
						},
		},
	);
	const html = await response.text();
	const handle = /name="handle" value="([^"]+)"/u.exec(html)?.[1] ?? "";
	const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
	return {
		status: response.status,
		location: response.headers.get("location"),
		session,
		html,
		handle,
		cookie,
		verifier,
		clientId: client,
	};
}

/** The Cookie header for posting the consent form: its binding cookie plus the user's session. */
export function consentCookies(page: ConsentPage): string
{
	return [page.cookie, page.session].filter((pair) => pair !== "").join("; ");
}

/** Approve the consent page with `access` and return the redirect back to the client. */
export async function approve(mf: Miniflare, page: ConsentPage, access: "read" | "write"): Promise<URL>
{
	return (await approveRemembering(mf, page, access)).redirect;
}

/** Approve the consent page with `access`; also return the remembered-approvals cookie the approval set. */
export async function approveRemembering(
	mf: Miniflare,
	page: ConsentPage,
	access: "read" | "write",
): Promise<
{
	redirect: URL;
	approvals: string;
}>
{
	const response = await mf.dispatchFetch(
		`${origin}/authorize`,
		{
			method: "POST",
			redirect: "manual",
			headers:
			{
				"content-type": "application/x-www-form-urlencoded",
				cookie: consentCookies(page),
			},
			body: new URLSearchParams(
				{
					handle: page.handle,
					access,
				},
			).toString(),
		},
	);
	if (response.status !== 302)
	{
		throw new Error(`approve: ${response.status} ${await response.text()}`);
	}
	const approvals = response.headers
		.getSetCookie()
		.map((header) => header.split(";")[0] ?? "")
		.find((pair) => pair.startsWith("__Host-oauth-approvals="));
	return {
		redirect: new URL(response.headers.get("location") ?? ""),
		approvals: approvals ?? "",
	};
}

export interface TokenResponse
{
	client_id: string;
	access_token: string;
	refresh_token: string | undefined;
	scope: string | undefined;
}

/** Exchange the redirect's code for tokens with the PKCE verifier. */
export async function exchange(mf: Miniflare, page: ConsentPage, redirect: URL): Promise<TokenResponse>
{
	const response = await mf.dispatchFetch(
		`${origin}/oauth/token`,
		{
			method: "POST",
			headers:
			{
				"content-type": "application/x-www-form-urlencoded",
			},
			body: new URLSearchParams(
				{
					grant_type: "authorization_code",
					code: redirect.searchParams.get("code") ?? "",
					redirect_uri: callback,
					client_id: page.clientId,
					code_verifier: page.verifier,
					resource: `${origin}/mcp`,
				},
			).toString(),
		},
	);
	if (response.status !== 200)
	{
		throw new Error(`token: ${response.status} ${await response.text()}`);
	}
	const body = await readBody(response);
	return {
		client_id: page.clientId,
		access_token: stringField(body, "access_token") ?? "",
		refresh_token: stringField(body, "refresh_token"),
		scope: stringField(body, "scope"),
	};
}

/** Trade `tokens`' refresh token for a new access and refresh token, the way an MCP client does once its access token expires; throws with the status on a refusal. */
export async function refresh(mf: Miniflare, tokens: TokenResponse): Promise<TokenResponse>
{
	const response = await mf.dispatchFetch(
		`${origin}/oauth/token`,
		{
			method: "POST",
			headers:
			{
				"content-type": "application/x-www-form-urlencoded",
			},
			body: new URLSearchParams(
				{
					grant_type: "refresh_token",
					refresh_token: tokens.refresh_token ?? "",
					client_id: tokens.client_id,
					resource: `${origin}/mcp`,
				},
			).toString(),
		},
	);
	if (response.status !== 200)
	{
		throw new Error(`refresh: ${response.status} ${await response.text()}`);
	}
	const body = await readBody(response);
	return {
		client_id: tokens.client_id,
		access_token: stringField(body, "access_token") ?? "",
		refresh_token: stringField(body, "refresh_token"),
		scope: stringField(body, "scope"),
	};
}

/** The whole browser flow as the `session` user: register, consent with `access`, and exchange the code for an access token. */
export async function accessToken(mf: Miniflare, session: string, access: "read" | "write"): Promise<TokenResponse>
{
	const page = await openConsent(mf, session);
	return exchange(mf, page, await approve(mf, page, access));
}

/** One JSON-RPC request to /mcp with a bearer token. */
export async function mcpRpc(
	mf: Miniflare,
	token: string | undefined,
	id: number,
	method: string,
	params: Record<string, unknown>,
): Promise<
{
	status: number;
	type: string | null;
	encoding: string | null;
	body: string;
}>
{
	const response = await mf.dispatchFetch(
		`${origin}/mcp`,
		{
			method: "POST",
			headers:
			{
				...mcpHeaders,
				"accept-encoding": "gzip",
				...(token === undefined
					? {}
					:
						{
							authorization: `Bearer ${token}`,
						}),
			},
			body: JSON.stringify(
				{
					jsonrpc: "2.0",
					id,
					method,
					params,
				},
			),
		},
	);
	return {
		status: response.status,
		type: response.headers.get("content-type"),
		encoding: response.headers.get("content-encoding"),
		body: await response.text(),
	};
}
