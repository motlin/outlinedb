import {cloudflare} from "@cloudflare/vite-plugin";
import {bindings} from "cf/config";
import {existsSync, readFileSync} from "node:fs";
import {defineConfig, mergeConfig} from "vite-plus";
import baseConfig from "./vite.config.js";
import {workerDevVars} from "./worker-dev-vars.js";

// Worker dev and build: the SPA, the Worker, the Durable Object and R2 run in local workerd on one port.
// Local-only vars come from the environment (cf-smoke sets the auth names) or packages/web/.dev.vars. Nothing here deploys.
const devVarsFile = new URL(".dev.vars", import.meta.url);
const devVars = Object.fromEntries(
	Object.entries(workerDevVars(existsSync(devVarsFile) ? readFileSync(devVarsFile, "utf8") : "", process.env)).map(
		([name, value]) => [name, bindings.text(value)],
	),
);

export default defineConfig(({command}) =>
	mergeConfig(
		baseConfig,
		{
			// The Worker owns /api, so the Node API proxy of the base config does not apply.
			server:
			{
				proxy: {},
			},
			// Workspace packages (@outlinedb/mcp, web, shared) resolve from source, so the Worker never builds against a missing or stale dist.
			environments:
			{
				worker:
				{
					resolve:
					{
						conditions: ["source"],
					},
				},
			},
			plugins: [
				cloudflare(
					{
						viteEnvironment:
						{
							name: "worker",
						},
						// Workers AI only runs remotely, which would need a Cloudflare login; its one use, related notes, needs Vectorize, which has no local simulator either.
						remoteBindings: false,
						persistState:
						{
							path: process.env.WORKER_PERSIST_DIR ?? "../cloudflare/.wrangler/state",
						},
						// packages/cloudflare/worker-configuration.d.ts holds the types (`vp run types:worker`).
						types:
						{
							generate: false,
						},
						// Dev only: values set here are written into the build output, so a build must never carry the local secrets.
						config: ({worker, ...config}) => (
						{
							...config,
							worker:
							{
								...worker,
								env:
								{
									...worker.env,
									...(command === "serve" ? devVars : {}),
								},
							},
						}),
					},
				),
			],
		},
	),
);
