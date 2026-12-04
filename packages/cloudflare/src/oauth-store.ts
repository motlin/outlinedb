import {DurableObject} from "cloudflare:workers";

/** The one OAuthStore instance; every location reads and writes OAuth state through it. */
const OAUTH_STORE_NAME = "oauth";

/** The most keys one `list` page returns, Workers KV's own cap. */
const MAX_LIST_LIMIT = 1000;

export interface OAuthListPage
{
	keys:
	{
		name: string;
		expiration?: number;
	}[];
	list_complete: boolean;
	cursor?: string;
}

/**
 * OAuth clients, grants and hashed tokens for the MCP connector, the workers-oauth-provider library's `OAUTH_KV`. They lived in Workers KV, whose reads are eventually consistent across locations: on 2026-12-03 a client rotated its refresh token twice through one location, then presented the newest token through another whose cached grant still named an older one, and was refused. One Durable Object gives every location the latest grant, and each refresh is one serialized read-modify-write.
 */
export class OAuthStore extends DurableObject
{
	constructor(ctx: DurableObjectState, env: Env)
	{
		super(ctx, env);
		ctx.storage.sql.exec(
			"CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)",
		);
	}

	/** The value under `key`, or null when it is missing or expired. */
	// fallow-ignore-next-line unused-class-member -- the oauthKv adapter invokes it over RPC
	get(key: string): string | null
	{
		const row = this.ctx.storage.sql
			.exec<
			{
				value: string;
			}>("SELECT value FROM entries WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)", key, nowSeconds())
			.toArray()[0];
		return row?.value ?? null;
	}

	/** Stores `value` under `key`, expiring `expirationTtl` seconds from now when given; also drops expired entries. */
	// fallow-ignore-next-line unused-class-member -- the oauthKv adapter invokes it over RPC
	put(key: string, value: string, expirationTtl?: number): void
	{
		const now = nowSeconds();
		this.ctx.storage.sql.exec("DELETE FROM entries WHERE expires_at IS NOT NULL AND expires_at <= ?", now);
		this.ctx.storage.sql.exec(
			"INSERT OR REPLACE INTO entries (key, value, expires_at) VALUES (?, ?, ?)",
			key,
			value,
			expirationTtl === undefined ? null : now + expirationTtl,
		);
	}

	// fallow-ignore-next-line unused-class-member -- the oauthKv adapter invokes it over RPC
	delete(key: string): void
	{
		this.ctx.storage.sql.exec("DELETE FROM entries WHERE key = ?", key);
	}

	/** Unexpired keys starting with `prefix` in key order, a page of at most `limit` after the key named by `cursor`. */
	// fallow-ignore-next-line unused-class-member -- the oauthKv adapter invokes it over RPC
	list(options: {prefix?: string | null; limit?: number; cursor?: string | null}): OAuthListPage
	{
		const limit = Math.min(options.limit ?? MAX_LIST_LIMIT, MAX_LIST_LIMIT);
		const prefix = options.prefix ?? "";
		const rows = this.ctx.storage.sql
			.exec<
			{
				key: string;
				expires_at: number | null;
			}>(
				"SELECT key, expires_at FROM entries WHERE substr(key, 1, ?) = ? AND key > ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY key LIMIT ?",
				prefix.length,
				prefix,
				options.cursor ?? "",
				nowSeconds(),
				limit + 1,
			)
			.toArray();
		const keys = rows.slice(0, limit).map((row) =>
			row.expires_at === null
				?
					{
						name: row.key,
					}
				:
					{
						name: row.key,
						expiration: row.expires_at,
					},
		);
		const complete = rows.length <= limit;
		return complete
			?
				{
					keys,
					list_complete: true,
				}
			:
				{
					keys,
					list_complete: false,
					cursor: keys.at(-1)?.name,
				};
	}
}

function nowSeconds(): number
{
	return Math.floor(Date.now() / 1000);
}

type KvGetType = "text" | "json" | "arrayBuffer" | "stream";

/**
 * A KVNamespace over the OAuthStore Durable Object, covering the calls workers-oauth-provider makes: `get` as text or JSON, `put` with `expirationTtl`, `delete`, and `list` by prefix and cursor. Each call opens its own stub: a stub belongs to the request that made it, and the Better Auth instance (whose account deletion revokes grants) outlives the request that built it.
 */
export function oauthKv(namespace: DurableObjectNamespace<OAuthStore>): KVNamespace
{
	const store = () => namespace.getByName(OAUTH_STORE_NAME);
	const adapter =
	{
		async get(
			key: string,
			options?:
				| KvGetType
				|
				  {
						type?: KvGetType;
				  },
		): Promise<unknown>
		{
			const type = typeof options === "string" ? options : (options?.type ?? "text");
			const value = await store().get(key);
			if (value === null || type === "text")
			{
				return value;
			}
			if (type === "json")
			{
				const parsed: unknown = JSON.parse(value);
				return parsed;
			}
			throw new Error(`OAuthStore get: unsupported type ${type}`);
		},
		async put(
			key: string,
			value: string,
			options?:
			{
				expirationTtl?: number;
			},
		): Promise<void>
		{
			await store().put(key, value, options?.expirationTtl);
		},
		async delete(key: string): Promise<void>
		{
			await store().delete(key);
		},
		async list(
			options:
			{
				prefix?: string | null;
				limit?: number;
				cursor?: string | null;
			} = {},
		): Promise<OAuthListPage>
		{
			return store().list(options);
		},
	};
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the library only calls the methods above
	return adapter as unknown as KVNamespace;
}
