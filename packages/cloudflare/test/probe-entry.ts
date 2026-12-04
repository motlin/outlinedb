import {AsyncLocalStorage} from "node:async_hooks";
import {CacheService} from "@outlinedb/shared/cache";
import {FAR_FUTURE_DATE} from "@outlinedb/shared/temporal";
import * as dbSchema from "@outlinedb/shared/db";
import {drizzle} from "drizzle-orm/durable-sqlite";
import type {OpInput, OpName, OpOutput, OpResult} from "@outlinedb/web/server-app";
import {AlarmSchedule} from "../src/alarm-schedule";
import {AlarmRuns} from "./alarm-runs";
import {deriveCredentialsKey, openSecret} from "../src/credentials-crypto";
import type {RowCounts} from "../src/row-meter";
import {UserStore} from "../src/user-store";
import type {AccountSync, AdminStatus, AdminSyncStatus, ProvisionInput, ProvisionResult} from "../src/user-store";
import worker from "../src/worker";

export {OAuthStore} from "../src/worker";
import type {WorkflowyImportView} from "../src/workflowy-import";

type Cursor = SqlStorageCursor<Record<string, SqlStorageValue>>;

/**
 * How the statements of the async context in progress are metered: "unmetered" bypasses the object's row meter (the
 * tests' own reads, such as status polls, are no cost of what they measure), and an array collects each cursor so a
 * measured call counts only its own rows, however other work interleaves with it.
 */
const metering = new AsyncLocalStorage<"unmetered" | Cursor[]>();

/**
 * The keys written to a bucket, in the order they landed, each awaitable by its ending, so a test can wait for an object
 * while the write is under way. A wait counts only keys landed since a mark taken before the write began, so a key an
 * earlier run wrote never satisfies it.
 */
class BucketWrites
{
	private readonly keys: string[] = [];
	private readonly waiting:
	{
		suffix: string;
		resolve: () => void;
	}[] = [];

	/** The bucket, recording each key it puts once the put lands. */
	watch(bucket: R2Bucket): R2Bucket
	{
		return new Proxy(
			bucket,
			{
				get: (target, property) =>
				{
					if (property === "put")
					{
						return async (...args: Parameters<R2Bucket["put"]>) =>
						{
							const put = await target.put(...args);
							this.landed(args[0]);
							return put;
						};
					}
					const value: unknown = Reflect.get(target, property);
					if (typeof value !== "function")
					{
						return value;
					}
					return (...args: unknown[]): unknown => Reflect.apply(value, target, args);
				},
			},
		);
	}

	/** A mark for {@link written}: how many keys have landed so far. */
	mark(): number
	{
		return this.keys.length;
	}

	/** Resolve once a key ending in `suffix` has landed since `mark`. */
	async written(suffix: string, mark: number): Promise<void>
	{
		if (this.keys.slice(mark).some((key) => key.endsWith(suffix)))
		{
			return;
		}
		await new Promise<void>((resolve) =>
		{
			this.waiting.push(
				{
					suffix,
					resolve,
				},
			);
		});
	}

	private landed(key: string): void
	{
		this.keys.push(key);
		for (const waiter of this.waiting.filter(({suffix}) => key.endsWith(suffix)))
		{
			this.waiting.splice(this.waiting.indexOf(waiter), 1);
			waiter.resolve();
		}
	}
}

/** Test-only subclass exposing the DO's raw SQLite state. */
export class ProbeStore extends UserStore
{
	private calls = 0;
	private readonly alarmRuns = new AlarmRuns(this.ctx.storage);
	private readonly snapshotWrites: BucketWrites;

	constructor(ctx: DurableObjectState, env: ConstructorParameters<typeof UserStore>[1])
	{
		const snapshotWrites = new BucketWrites();
		super(
			ctx,
			{
				...env,
				SNAPSHOTS: snapshotWrites.watch(env.SNAPSHOTS),
			},
		);
		this.snapshotWrites = snapshotWrites;
		const {sql} = ctx.storage;
		const metered = sql.exec.bind(sql);
		// The prototype's exec, which the row meter shadows with its own property.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the prototype is SqlStorage's
		const unmetered = (Object.getPrototypeOf(sql) as SqlStorage).exec.bind(sql);
		Object.defineProperty(
			sql,
			"exec",
			{
				value: <T extends Record<string, SqlStorageValue>>(query: string, ...bindings: unknown[]) =>
				{
					const scope = metering.getStore();
					if (scope === "unmetered")
					{
						return unmetered<T>(query, ...bindings);
					}
					const cursor = metered<T>(query, ...bindings);
					scope?.push(cursor);
					return cursor;
				},
				configurable: true,
			},
		);
	}

	override async syncStatus(): Promise<AdminSyncStatus>
	{
		return metering.run("unmetered", async () => super.syncStatus());
	}

	override async accountSync(): Promise<AccountSync>
	{
		return metering.run("unmetered", async () => super.accountSync());
	}

	override async adminStatus(): Promise<AdminStatus>
	{
		return metering.run("unmetered", async () => super.adminStatus());
	}

	override workflowyImportStatus(): WorkflowyImportView
	{
		return metering.run("unmetered", () => super.workflowyImportStatus());
	}

	override async alarm(): Promise<void>
	{
		await this.alarmRuns.run(async () => super.alarm());
	}

	/** Resolve once the alarm runs the tests' requests armed for now have all finished, and none is due. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async alarmsSettled(): Promise<void>
	{
		await this.alarmRuns.settled();
	}

	/** A mark in the log of objects parked in R2, taken before a run starts, so {@link parked} waits for that run alone. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	parkMark(): number
	{
		return this.snapshotWrites.mark();
	}

	/**
	 * Resolve once an object whose key ends in `suffix` is parked in R2 after `mark`, though the run may still be under
	 * way; what earlier runs parked never counts.
	 */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async parked(suffix: string, mark: number): Promise<void>
	{
		await this.snapshotWrites.written(suffix, mark);
	}

	/** Drain the outbox as the alarm does, counting only the rows the drain read and wrote, and why it failed. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async measuredDrain(): Promise<
		RowCounts &
		{
			error: string | null;
		}
	>
	{
		const cursors: Cursor[] = [];
		const error = await metering.run(cursors, async () =>
		{
			try
			{
				await this.drainOutbox?.();
				return null;
			}
			catch (thrown)
			{
				return thrown instanceof Error ? thrown.message : String(thrown);
			}
		});
		return {
			rowsRead: cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0),
			rowsWritten: cursors.reduce((sum, cursor) => sum + cursor.rowsWritten, 0),
			error,
		};
	}

	/** Run one sync alarm now, counting only the rows it read and wrote. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async measuredSyncAlarm(): Promise<RowCounts>
	{
		const cursors: Cursor[] = [];
		this.ctx.storage.kv.put("alarm:sync", Date.now());
		await metering.run(cursors, async () => this.alarm());
		return {
			rowsRead: cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0),
			rowsWritten: cursors.reduce((sum, cursor) => sum + cursor.rowsWritten, 0),
		};
	}

	/**
	 * Stands in for workflowy.com's `/ws/signal/` endpoint: each upgrade is answered with one end of a fresh socket pair,
	 * and the other end, which records what the object sends and whether it closed, plays workflowy.com.
	 */
	protected override async signalFetch(url: string, init: RequestInit): Promise<Response>
	{
		const [client, server] = Object.values(new WebSocketPair());
		if (client === undefined || server === undefined)
		{
			throw new Error("no socket pair");
		}
		server.accept();
		const connection =
		{
			url,
			cookie: new Headers(init.headers).get("cookie"),
			frames: [] as string[],
			closed: false,
		};
		server.addEventListener("message", (event) =>
		{
			connection.frames.push(String(event.data));
		});
		this.signalCloses.push(
			new Promise((resolve) =>
			{
				server.addEventListener("close", () =>
				{
					connection.closed = true;
					resolve();
				});
			}),
		);
		this.signalConnections.push(connection);
		this.signalServer = server;
		return Promise.resolve(
			new Response(
				null,
				{
					status: 101,
					webSocket: client,
				},
			),
		);
	}

	private readonly signalConnections:
	{
		url: string;
		cookie: string | null;
		frames: string[];
		closed: boolean;
	}[] = [];
	/** Settles as the signal socket of the same index closes. */
	private readonly signalCloses: Promise<void>[] = [];
	private signalServer: WebSocket | undefined;

	/** Resolve once the newest signal socket closes. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async signalClosed(): Promise<void>
	{
		await this.signalCloses.at(-1);
	}

	/** Every signal socket the object opened, as JSON: where it went, with which cookie, what it sent, whether it closed. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	signalLog(): string
	{
		return JSON.stringify(this.signalConnections);
	}

	/** Send workflowy.com's nudge down the newest signal socket, as when another client edits the account's tree. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	signalNudge(): void
	{
		this.signalServer?.send(
			JSON.stringify(
				{
					type: "signal.entity.updated",
					channel:
					{
						type: "OWNER_DOCUMENT_UPDATE",
					},
				},
			),
		);
	}

	/** The live stored Workflowy session cookie, opened with this object's key; null when none is stored. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async openedWorkflowySession(): Promise<string | null>
	{
		const sealed = this.workflowyConnection.session();
		const secret = this.env.OUTLINEDB_CREDENTIALS_KEY;
		if (sealed === undefined || secret === undefined)
		{
			return null;
		}
		return openSecret(await deriveCredentialsKey(secret, this.ctx.id.toString()), sealed);
	}

	/**
	 * The live workflowy.com login attempt with its sealed state opened, expired or not, as JSON (an RPC object would
	 * arrive with another realm's prototype); null when none is live.
	 */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	async openedWorkflowyLoginAttempt(): Promise<string | null>
	{
		const row = this.ctx.storage.sql
			.exec(
				"SELECT attempt_id, workflowy_email, state_iv, state_ciphertext FROM workflowy_login_attempt WHERE system_to = ?",
				FAR_FUTURE_DATE,
			)
			.toArray()[0];
		const secret = this.env.OUTLINEDB_CREDENTIALS_KEY;
		if (
			row === undefined ||
			secret === undefined ||
			!(row.state_iv instanceof ArrayBuffer) ||
			!(row.state_ciphertext instanceof ArrayBuffer)
		)
		{
			return null;
		}
		const opened = await openSecret(
			await deriveCredentialsKey(secret, this.ctx.id.toString()),
			{
				iv: new Uint8Array(row.state_iv),
				ciphertext: new Uint8Array(row.state_ciphertext),
			},
		);
		return JSON.stringify(
			{
				attemptId: row.attempt_id,
				email: row.workflowy_email,
				state: JSON.parse(opened) as unknown,
			},
		);
	}

	/** Move the live login attempt's expiry `ms` earlier, as if that much time had passed. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	ageWorkflowyLoginAttempt(ms: number): void
	{
		this.ctx.storage.sql.exec(
			"UPDATE workflowy_login_attempt SET expires_at = expires_at - ? WHERE system_to = ?",
			ms,
			FAR_FUTURE_DATE,
		);
	}

	/** Every row of every table, prefixed with its table's name (each BLOB as `blob:<hex>`) and every key-value entry: all an attacker holding the database sees. */
	// fallow-ignore-next-line unused-class-member -- tests invoke it over RPC
	storageDump(): string
	{
		const {sql, kv} = this.ctx.storage;
		const tables = sql
			.exec("SELECT name FROM sqlite_master WHERE type = 'table'")
			.toArray()
			.flatMap((row) => (typeof row.name === "string" ? [row.name] : []));
		const rows = tables.flatMap((table) =>
			sql
				.exec(`SELECT * FROM "${table}"`)
				.toArray()
				.map((row) =>
					[
						table,
						...Object.values(row).map((value) =>
							value instanceof ArrayBuffer ? `blob:${Buffer.from(value).toString("hex")}` : String(value),
						),
					].join("|"),
				),
		);
		const entries = [...kv.list()].map(([key, value]) => `${key}=${String(value)}`);
		return [...rows, ...entries].join("\n");
	}

	/** Counts every op so tests can assert the one-call-per-request rule. */
	override async call<K extends OpName>(op: K, input: OpInput<K>): Promise<OpResult<OpOutput<K>>>
	{
		this.calls++;
		return super.call(op, input);
	}

	/** Counts every `provision` RPC, kept in storage so the count survives a restart. */
	override provision(input: ProvisionInput): ProvisionResult
	{
		this.ctx.storage.kv.put("__provisions", String(Number(this.ctx.storage.kv.get("__provisions") ?? 0) + 1));
		return super.provision(input);
	}

	override fetch(request: Request): Response
	{
		const url = new URL(request.url);
		return metering.run("unmetered", () => this.probe(request, url));
	}

	private probe(request: Request, url: URL): Response
	{
		if (url.pathname === "/__alarm-due")
		{
			const job = url.searchParams.get("job");
			return Response.json(
				{
					due:
						job === "outbox" || job === "sync" || job === "import" || job === "embeddings"
							? new AlarmSchedule(this.ctx.storage).due(job)
							: null,
				},
			);
		}
		if (url.pathname === "/__abort")
		{
			// The object dies mid-whatever, as when it runs out of memory; the next request or alarm gets a new instance.
			this.ctx.abort("simulated out of memory");
		}
		if (url.pathname === "/__provisions")
		{
			return Response.json(
				{
					provisions: Number(this.ctx.storage.kv.get("__provisions") ?? 0),
				},
			);
		}
		if (url.pathname === "/__tables")
		{
			// Without __drizzle_migrations, unlike /__probe, so it answers for a wiped object too.
			const tables = this.ctx.storage.sql
				.exec(
					"SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 4) != '_cf_' ORDER BY name",
				)
				.toArray()
				.flatMap((row) => (typeof row.name === "string" ? [row.name] : []));
			return Response.json(
				{
					tables,
				},
			);
		}
		if (url.pathname === "/__probe")
		{
			const names = this.ctx.storage.sql
				.exec("SELECT name FROM sqlite_master ORDER BY name")
				.toArray()
				.flatMap((row) => (typeof row.name === "string" ? [row.name] : []));
			const schema = this.ctx.storage.sql
				.exec("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name")
				.toArray();
			const migrations = Number(
				this.ctx.storage.sql.exec("SELECT count(*) AS n FROM __drizzle_migrations").one().n,
			);
			return Response.json(
				{
					names,
					schema,
					migrations,
					appliedOnBoot: this.appliedOnBoot,
				},
			);
		}
		if (url.pathname === "/__sync-due-now")
		{
			// A scheduled sync's due time moves to now, as when its time arrives; the real alarm then runs it.
			const schedule = new AlarmSchedule(this.ctx.storage);
			if (schedule.due("sync") === null)
			{
				return new Response(
					"no sync is scheduled",
					{
						status: 409,
					},
				);
			}
			void schedule.set("sync", Date.now());
			return new Response(
				null,
				{
					status: 204,
				},
			);
		}
		if (url.pathname === "/__calls")
		{
			const calls = this.calls;
			if (url.searchParams.has("reset"))
			{
				this.calls = 0;
			}
			return Response.json(
				{
					calls,
				},
			);
		}
		if (url.pathname === "/__internal-metadata")
		{
			return Response.json(
				this.ctx.storage.sql
					.exec(
						`SELECT node_id, numbered_start FROM node_display_metadata WHERE system_to = ${FAR_FUTURE_DATE} ORDER BY node_id`,
					)
					.toArray(),
			);
		}
		if (url.pathname === "/__tree-log")
		{
			const txId = this.ctx.storage.sql
				.exec(
					`SELECT transaction_id FROM tree_transactions WHERE tree_id = 'main' AND system_to = ${FAR_FUTURE_DATE}`,
				)
				.toArray()
				.map((row) => row.transaction_id);
			const mirrors = this.ctx.storage.sql
				.exec(
					`SELECT mirror_id, original_id FROM mirrors WHERE system_to = ${FAR_FUTURE_DATE} ORDER BY mirror_id`,
				)
				.toArray();
			return Response.json(
				{
					txId: txId[0] ?? null,
					mirrors,
				},
			);
		}
		if (url.pathname === "/__nodes")
		{
			// Every live node's parent, name and completion time (Unix seconds), so an import's tree reads in one probe.
			return Response.json(
				this.ctx.storage.sql
					.exec(
						"SELECT c.id, c.parent_id AS parentId, c.name, m.completed_at AS completedAt FROM node_content c " +
							"JOIN node_metadata m ON m.node_id = c.id AND m.system_to = c.system_to " +
							`WHERE c.system_to = ${FAR_FUTURE_DATE} ORDER BY c.id`,
					)
					.toArray(),
			);
		}
		if (url.pathname === "/__seed")
		{
			const parentId = url.searchParams.get("parent");
			new CacheService(
				drizzle(
					this.ctx.storage,
					{
						schema: dbSchema,
					},
				),
			).insertNode(
				{
					id: url.searchParams.get("id") ?? "seed-node",
					name: url.searchParams.get("name") ?? "seeded",
					note: null,
					parent_id: parentId,
					priority: Number(url.searchParams.get("priority") ?? 100),
					createdAt: 1,
					modifiedAt: 1,
				},
				parentId,
			);
			return Response.json(
				{
					ok: true,
				},
			);
		}
		return super.fetch(request);
	}
}

export default worker;
