import {parseEnv} from "node:util";

const NAMES = [
	"DEV_IDENTITY",
	"WORKFLOWY_API_URL",
	"APP_ORIGIN",
	"BETTER_AUTH_SECRET",
	"OUTLINEDB_CREDENTIALS_KEY",
	"EMAIL_PROVIDER",
	"SIGNUP_INVITES",
	"SIGNUP_MODE",
	"TURNSTILE_SECRET_KEY",
	"TURNSTILE_SITE_KEY",
];

/** The Worker's local-only values, from the text of .dev.vars and the environment, which wins. The Cloudflare plugin reads .dev.vars itself, but only for names cloudflare.config.ts declares as secrets, and these are optional. */
export function workerDevVars(file: string, environment: Record<string, string | undefined>): Record<string, string>
{
	const fromFile = parseEnv(file);
	return Object.fromEntries(
		NAMES.flatMap((name) =>
		{
			const value = environment[name] ?? fromFile[name];
			return value ? [[name, value]] : [];
		}),
	);
}
