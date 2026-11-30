import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import path from "node:path";
import type {Plugin} from "vite";

/** What git holds while it writes the working tree: the index lock during a checkout, merge, reset or single pick, and the state directory for the whole of a rebase, so the gaps between picks hold too. */
const GIT_BUSY_MARKERS = ["index.lock", "rebase-merge", "rebase-apply"];
const POLL_MS = 100;
/** How long the tree must stay quiet after git lets go before the page reloads, so the watcher's last change events land and invalidate their cached transforms first. */
const QUIET_MS = 300;

/** The repository's git directory (a worktree's own, under the main checkout's .git/worktrees), or undefined outside a repository. */
export function gitDirOf(root: string): string | undefined
{
	try
	{
		return execFileSync(
			"git",
			["rev-parse", "--absolute-git-dir"],
			{
				cwd: root,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "ignore"],
			},
		).trim();
	}
	catch
	{
		return undefined;
	}
}

/**
 * Holds file changes while git writes the working tree. hold() answers each change: true means the caller drops it, and once git has let go and the tree has stayed quiet, reload runs exactly once for the whole held batch.
 */
export function createGitReloadGate(
	gitDir: string | undefined,
	reload: () => void,
):
{
	hold(): boolean;
	stop(): void;
}
{
	let poll: ReturnType<typeof setInterval> | undefined;
	let lastActivity = 0;
	const busy = () => gitDir !== undefined && GIT_BUSY_MARKERS.some((marker) => existsSync(path.join(gitDir, marker)));
	const stop = () =>
	{
		clearInterval(poll);
		poll = undefined;
	};
	return {
		hold()
		{
			if (poll === undefined && !busy())
			{
				return false;
			}
			lastActivity = Date.now();
			poll ??= setInterval(() =>
			{
				if (busy())
				{
					lastActivity = Date.now();
				}
				else if (Date.now() - lastActivity >= QUIET_MS)
				{
					stop();
					reload();
				}
			}, POLL_MS);
			return true;
		},
		stop,
	};
}

/**
 * Dev only: a git checkout or rebase writes files one at a time, and a reload Vite sends partway through can load a new module against a stale importer, leaving a blank page whose modules never registered for HMR. This holds every client HMR update and reload while git is writing, then sends one full reload once it has finished. An index.html change still reloads mid-write, since Vite reloads for HTML whatever the hook returns.
 */
export function gitReloadGate(): Plugin
{
	let gate: ReturnType<typeof createGitReloadGate> | undefined;
	return {
		name: "git-reload-gate",
		apply: "serve",
		enforce: "post",
		configureServer(server)
		{
			gate = createGitReloadGate(gitDirOf(server.config.root), () =>
			{
				server.config.logger.info(
					"page reload (git finished writing files)",
					{
						timestamp: true,
					},
				);
				server.environments.client.hot.send(
					{
						type: "full-reload",
						path: "*",
					},
				);
			});
			server.httpServer?.once("close", () => gate?.stop());
		},
		hotUpdate({modules})
		{
			return this.environment.name === "client" && gate?.hold() === true ? [] : modules;
		},
	};
}
