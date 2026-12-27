// Browser smoke against a local `vp dev -c vite.worker.config.ts` (Cloudflare Vite plugin), never contacting workflowy.com. Outside verify: it needs a Chromium install, spawns workerd,
// and reaches Cloudflare's Turnstile with its published always-pass test keys.
import {spawn, spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright-core";
import {chromiumPath} from "./chromium-path.ts";
import type {Browser, BrowserContext, Page} from "playwright-core";

const webDir = new URL("../../web", import.meta.url).pathname;
const port = process.env.SMOKE_PORT ?? "8798";
const base = `http://localhost:${port}`;
const editedName = "Smoke home edited";

const preferences =
{
	dateFormat: null,
	timeFormat: null,
	weekStartDay: null,
	slashDiscovered: false,
	notesRootId: null,
	weeklyReportOn: false,
	showCompleted: false,
	showKeyboardShortcuts: false,
	sameColorForLinks: false,
	strikeThroughCompletedTodos: false,
	displayImagePreviewsAsThumbnails: false,
	ignoreYoutube: false,
	ignoreYtShort: false,
	ignoreTwitter: false,
	ignoreLoom: false,
	unsubscribeFromSummaryEmails: false,
	unsubscribeFromCommentsEmails: false,
	theme: null,
	account: null,
};

const homeId = "00000000-0000-4000-8000-000000000001";
/** The dev outline the smoke seeds over the API: a home node with two children. */
const seedNodes = [
	{
		id: homeId,
		parent_id: null,
		name: "Smoke home",
	},
	{
		id: "00000000-0000-4000-8000-000000000002",
		parent_id: homeId,
		name: "Alpha task",
	},
	{
		id: "00000000-0000-4000-8000-000000000003",
		parent_id: homeId,
		name: "Beta task",
	},
];
const persist = mkdtempSync(join(tmpdir(), "wf-cf-smoke-"));
const migrate = spawnSync(
	"vp",
	[
		"exec",
		"cf",
		"d1",
		"migrations",
		"apply",
		"754f5300-f773-489b-8ca1-89dd8d6077f3",
		"--local",
		"--dir",
		"../cloudflare/migrations",
		"--persist-to",
		persist,
	],
	{
		cwd: webDir,
		stdio: "inherit",
	},
);
if (migrate.status !== 0)
{
	throw new Error("applying the AUTH_DB migrations failed");
}
/**
 * Auth for the signup path. A plain record, since the generated Worker types pin these names in `process.env` to their
 * production values.
 */
const authVars: Record<string, string> =
{
	APP_ORIGIN: base,
	BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
	EMAIL_PROVIDER: "log",
	SIGNUP_MODE: "open",
	// Cloudflare's published always-pass Turnstile test keys.
	TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
	TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
};
const devServer = spawn(
	"vp",
	["dev", "-c", "vite.worker.config.ts", "--port", port, "--strictPort"],
	{
		cwd: webDir,
		env:
		{
			...process.env,
			WORKER_PERSIST_DIR: persist,
			DEV_IDENTITY: "dev",
			...authVars,
		},
		stdio: ["ignore", "pipe", "inherit"],
		// Own process group, so the kill below also reaches the node and workerd children of vp.
		detached: true,
	},
);
/** The dev server's output, echoed and kept, since the log sender prints each email (and its verify link) there. */
let devOutput = "";
devServer.stdout.on("data", (chunk: Buffer) =>
{
	process.stdout.write(chunk);
	devOutput += chunk.toString();
});

/**
 * The first match of `pattern` in the dev server's output, checked as each chunk arrives rather than on a timer. Rejects
 * when the server exits first or nothing matches within `timeoutMs`.
 */
async function devOutputMatch(pattern: RegExp, what: string, timeoutMs = 60_000): Promise<string>
{
	return new Promise((resolve, reject) =>
	{
		const onData = (): void =>
		{
			const match = pattern.exec(devOutput)?.[0];
			if (match !== undefined)
			{
				stop();
				resolve(match);
			}
		};
		const onExit = (code: number | null): void =>
		{
			stop();
			reject(new Error(`the dev server exited (${code}) before ${what}`));
		};
		const timer = setTimeout(() =>
		{
			stop();
			reject(new Error(`timed out waiting for ${what}`));
		}, timeoutMs);
		const stop = (): void =>
		{
			clearTimeout(timer);
			devServer.stdout.off("data", onData);
			devServer.off("exit", onExit);
		};
		devServer.stdout.on("data", onData);
		devServer.on("exit", onExit);
		onData();
	});
}

/** These three routes read account state the never-provisioned dev object does not hold, so the smoke answers them itself. */
async function stubInternalApi(target: Page | BrowserContext): Promise<void>
{
	await target.route("**/api/v1/home", async (route) =>
		route.fulfill(
			{
				json:
				{
					layoutMode: "bullets",
				},
			},
		),
	);
	await target.route("**/api/v1/tags", async (route) =>
		route.fulfill(
			{
				json:
				{
					colors: {},
				},
			},
		),
	);
	await target.route("**/api/v1/preferences", async (route) =>
		route.fulfill(
			{
				json: preferences,
			},
		),
	);
}

/**
 * Signs up a new user in a fresh context, opens the verify link the log sender printed, says yes on the wizard step, and
 * lands on the outline with the import dialog open at its Connect step.
 */
async function signupVerifyAndLand(active: Browser): Promise<void>
{
	const context = await active.newContext();
	await stubInternalApi(context);
	const signup = await context.newPage();
	page = signup;
	const email = `smoke-${Date.now()}@example.com`;
	await signup.goto(`${base}/signup`);
	await signup.locator("input[name=email]").fill(email);
	await signup.locator("input[name=password]").fill("smoke password 1");
	await signup.waitForFunction(
		() => (document.querySelector<HTMLInputElement>("input[name=cf-turnstile-response]")?.value ?? "") !== "",
		undefined,
		{
			timeout: 60_000,
		},
	);
	await signup.locator("form button[type=submit]").click();
	await signup.waitForURL(
		"**/verify-email?**",
		{
			timeout: 15_000,
		},
	);
	// The log sender prints the text body as a quoted string, so the link ends at a quote or its escaped newline.
	const verifyUrl = await devOutputMatch(
		new RegExp(`${base}/api/auth/verify-email\\?[^\\s'"\\\\]+`, "u"),
		"the verification email in the log sender's output",
	);
	await signup.goto(verifyUrl);
	// The verify link lands on the signup wizard step; "yes" opens the outline with the import dialog at its Connect step.
	await signup.waitForURL(
		(url) => url.pathname === "/welcome",
		{
			timeout: 15_000,
		},
	);
	await signup
		.getByRole(
			"button",
			{
				name: "Yes, connect workflowy.com",
			},
		)
		.click();
	await signup.waitForURL(
		(url) => url.pathname === "/",
		{
			timeout: 15_000,
		},
	);
	await signup.locator(".outline-container").waitFor(
		{
			timeout: 30_000,
		},
	);
	await signup.locator("[data-workflowy-import-step=Connect] input[name=workflowy-email]").waitFor(
		{
			timeout: 15_000,
		},
	);
	if (new URL(signup.url()).searchParams.has("import"))
	{
		throw new Error(`expected the import parameter dropped once the import dialog opened, got ${signup.url()}`);
	}
	const session: unknown = await (await signup.request.get(`${base}/api/auth/get-session`)).json();
	const signedIn =
		typeof session === "object" &&
		session !== null &&
		"user" in session &&
		typeof session.user === "object" &&
		session.user !== null &&
		"email" in session.user &&
		session.user.email === email;
	if (!signedIn || new URL(signup.url()).pathname !== "/")
	{
		throw new Error(`expected ${email} signed in on the outline, got ${signup.url()}`);
	}
	await context.close();
}

let browser: Browser | undefined;
let page: Page | undefined;
let failure: unknown;
try
{
	// Vite prints its Local URL once the server listens, with the Worker loaded in process by the Cloudflare plugin.
	await devOutputMatch(/Local:/u, "the worker dev server to listen");
	const health = await fetch(`${base}/health`);
	if (!health.ok)
	{
		throw new Error(`/health answered ${health.status}: ${await health.text()}`);
	}
	for (const node of seedNodes)
	{
		const created = await fetch(
			`${base}/api/v1/nodes`,
			{
				method: "POST",
				headers:
				{
					"content-type": "application/json",
				},
				body: JSON.stringify(node),
			},
		);
		if (created.status !== 201)
		{
			throw new Error(`seeding ${node.name} answered ${created.status}: ${await created.text()}`);
		}
	}

	browser = await chromium.launch(
		{
			executablePath: chromiumPath(),
		},
	);
	page = await browser.newPage();
	await stubInternalApi(page);
	await page.goto(base);
	const target = page
		.locator(
			".name",
			{
				hasText: "Smoke home",
			},
		)
		.last();
	await target.waitFor(
		{
			timeout: 30_000,
		},
	);
	const saved = page.waitForResponse(
		(response) =>
			response.request().method() === "POST" &&
			new URL(response.url()).pathname === `/api/v1/nodes/${homeId}` &&
			response.request().postData()?.includes(editedName) === true,
		{
			timeout: 15_000,
		},
	);
	await target.click();
	await page.keyboard.press("End");
	await page.keyboard.type(" edited");
	await page.keyboard.press("Escape");
	await page.getByText(editedName).first().waitFor(
		{
			timeout: 15_000,
		},
	);
	const save = await saved;
	if (!save.ok())
	{
		throw new Error(`saving the edit answered ${save.status()}: ${await save.text()}`);
	}
	const read: unknown = await (await fetch(`${base}/api/v1/nodes/${homeId}`)).json();
	const persisted =
		typeof read === "object" &&
		read !== null &&
		"node" in read &&
		typeof read.node === "object" &&
		read.node !== null &&
		"name" in read.node &&
		read.node.name === editedName;
	if (!persisted)
	{
		throw new Error(
			`expected the Durable Object to hold the edit once its save answered, read ${JSON.stringify(read)}`,
		);
	}
	console.log("smoke ok: home page loaded, edit shown and persisted in the Durable Object");
	await signupVerifyAndLand(browser);
	console.log("smoke ok: signed up, verified through the log sender and landed on the outline");
}
catch (error)
{
	failure = error;
	console.error(page?.url());
	const shot = process.env.SMOKE_SHOT;
	if (shot !== undefined)
	{
		await page?.screenshot(
			{
				path: shot,
			},
		);
	}
}
finally
{
	await browser?.close();
	process.kill(-(devServer.pid ?? 0), "SIGTERM");
	await new Promise<void>((resolve) =>
	{
		const timer = setTimeout(resolve, 5000);
		devServer.on("exit", () =>
		{
			clearTimeout(timer);
			resolve();
		});
	});
	rmSync(
		persist,
		{
			recursive: true,
			force: true,
		},
	);
}
if (failure !== undefined)
{
	console.error(failure);
	process.exit(1);
}
