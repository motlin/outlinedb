import {bindings, defineConfig, exports} from "cf/config";

// The Worker that serves app.outlinedb.com. This sits at the Vite root, where the Cloudflare Vite plugin and cf both look for it; the Worker's code is in packages/cloudflare.
export default defineConfig(
	{
		worker:
		{
			name: "outlinedb",
			// A path, not an import: @outlinedb/cloudflare depends on this package, so importing it here would be a cycle.
			entrypoint: "../cloudflare/src/worker.ts",
			compatibilityDate: "2026-08-01",
			compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
			limits:
			{
				cpuMs: 300_000,
			},
			// Served only on the custom domain; workers.dev and preview URLs are off.
			domains: ["app.outlinedb.com"],
			workersDev: false,
			previewUrls: false,
			// Workers Logs, unsampled, so every exception, Durable Object reset and out-of-memory crash is kept (head sampling drops whole invocations, errors included). Week of 2026-11-16: ~1.3k Worker requests + ~16k Durable Object invocations, about 75k log events a month, under 0.5% of the 20M Workers Paid includes ($0.60 per million after). Lower headSamplingRate only if that nears 20M. Traces stay off: each span is a billed event too.
			observability:
			{
				logs:
				{
					enabled: true,
					headSamplingRate: 1,
					invocationLogs: true,
				},
				traces:
				{
					enabled: false,
				},
			},
			assets:
			{
				notFoundHandling: "single-page-application",
				runWorkerFirst: ["/health", "/api/*", "/mcp", "/authorize", "/oauth/*", "/.well-known/*"],
			},
			// The live Durable Object classes. An entry's storage never changes, and removing one takes a tombstone: https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/
			exports:
			{
				UserStore: exports.durableObject(
					{
						storage: "sqlite",
					},
				),
				OAuthStore: exports.durableObject(
					{
						storage: "sqlite",
					},
				),
			},
			env:
			{
				ASSETS: bindings.assets(),
				USER_STORE: bindings.durableObject(
					{
						worker: "outlinedb",
						exportName: "UserStore",
					},
				),
				// Holds the MCP connector's OAuth clients, grants and hashed tokens in one instance (oauth-store.ts); Workers KV's cross-location staleness refused rotated refresh tokens.
				OAUTH_STORE: bindings.durableObject(
					{
						worker: "outlinedb",
						exportName: "OAuthStore",
					},
				),
				// Better Auth users, sessions and verification tokens. CI applies packages/cloudflare/migrations remotely before each deploy.
				AUTH_DB: bindings.d1(
					{
						name: "outlinedb-auth",
						id: "754f5300-f773-489b-8ca1-89dd8d6077f3",
					},
				),
				SNAPSHOTS: bindings.r2(
					{
						name: "outlinedb-snapshots",
					},
				),
				// Attachment bytes, under each user's Durable Object id.
				FILES: bindings.r2(
					{
						name: "outlinedb-files",
					},
				),
				// Related notes: Workers AI embeds with @cf/qwen/qwen3-embedding-0.6b (1024 dims), Vectorize stores and ranks the vectors. Vectorize has no local simulator, so `just dev` runs without it.
				AI: bindings.ai(),
				RELATED_INDEX: bindings.vectorize(
					{
						name: "outlinedb-related",
					},
				),
				// One data point per whole-tree workflowy.com download (blobs: cause, outcome; doubles: bytes, duration ms), which scripts/cloudflare-usage-alert.mjs counts each day.
				TREE_DOWNLOADS: bindings.analyticsEngineDataset(
					{
						name: "outlinedb_tree_downloads",
					},
				),
				// Cloudflare Email Service sends Better Auth mail from EMAIL_FROM; no destination restriction so any user can be mailed (Workers Paid). Without the domain onboarded only send() fails, with E_SENDER_DOMAIN_NOT_AVAILABLE.
				EMAIL: bindings.sendEmail(),
				// OUTLINEDB_CREDENTIALS_KEY (seals each account's workflowy.com session) must not be a text binding: deploy would reset it. Set it as a secret; use .dev.vars locally (also DEV_IDENTITY).
				SYNC_INTERVAL_MINUTES: bindings.text("60"),
				EMAIL_PROVIDER: bindings.text("cloudflare"),
				EMAIL_FROM: bindings.text("no-reply@outlinedb.com"),
				// Better Auth's link origin and only trusted origin. /api/auth/* answers 503 until the BETTER_AUTH_SECRET secret is set.
				APP_ORIGIN: bindings.text("https://app.outlinedb.com"),
				// closed, invite (emails in the SIGNUP_INVITES secret) or open.
				SIGNUP_MODE: bindings.text("open"),
				// Public key of the OutlineDB Turnstile widget (app.outlinedb.com, managed); its secret is the TURNSTILE_SECRET_KEY secret.
				TURNSTILE_SITE_KEY: bindings.text("0x4AAAAAAF9lnLIbCzEVI1SE"),
			},
		},
	},
);
