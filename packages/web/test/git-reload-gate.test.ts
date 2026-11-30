import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {createGitReloadGate, gitDirOf} from "../src/dev/git-reload-gate.js";

describe("the dev-only git reload gate", () =>
{
	let gitDir: string;

	beforeEach(() =>
	{
		vi.useFakeTimers();
		gitDir = mkdtempSync(path.join(tmpdir(), "git-reload-gate-"));
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		rmSync(
			gitDir,
			{
				recursive: true,
				force: true,
			},
		);
	});

	it("passes changes through while git is idle, holds them while git writes the tree, then reloads once the tree is quiet", () =>
	{
		const reloads: string[] = [];
		const gate = createGitReloadGate(gitDir, () =>
		{
			reloads.push("reload");
		});
		const lock = path.join(gitDir, "index.lock");

		const idle = gate.hold();
		writeFileSync(lock, "");
		const duringCheckout = [gate.hold(), gate.hold()];
		vi.advanceTimersByTime(5000);
		const whileLocked = reloads.length;
		rmSync(lock);
		vi.advanceTimersByTime(200);
		const beforeQuiet = reloads.length;
		// A change event the watcher delivers after git let go still joins the held batch and restarts the quiet wait.
		const late = gate.hold();
		vi.advanceTimersByTime(299);
		const beforeLateQuiet = reloads.length;
		vi.advanceTimersByTime(100);
		const afterQuiet = reloads.length;
		const afterReload = gate.hold();
		vi.advanceTimersByTime(5000);

		expect(
			{
				idle,
				duringCheckout,
				whileLocked,
				beforeQuiet,
				late,
				beforeLateQuiet,
				afterQuiet,
				afterReload,
				reloads,
			},
		).toStrictEqual(
			{
				idle: false,
				duringCheckout: [true, true],
				whileLocked: 0,
				beforeQuiet: 0,
				late: true,
				beforeLateQuiet: 0,
				afterQuiet: 1,
				afterReload: false,
				reloads: ["reload"],
			},
		);
	});

	it("holds for the whole of a rebase, across the gaps between picks when no index lock exists", () =>
	{
		const reloads: string[] = [];
		const gate = createGitReloadGate(gitDir, () =>
		{
			reloads.push("reload");
		});
		const rebase = path.join(gitDir, "rebase-merge");
		mkdirSync(rebase);

		const held = gate.hold();
		vi.advanceTimersByTime(5000);
		const betweenPicks = reloads.length;
		rmSync(
			rebase,
			{
				recursive: true,
			},
		);
		vi.advanceTimersByTime(1000);

		expect(
			{
				held,
				betweenPicks,
				reloads,
			},
		).toStrictEqual(
			{
				held: true,
				betweenPicks: 0,
				reloads: ["reload"],
			},
		);
	});

	it("never holds outside a git repository", () =>
	{
		const gate = createGitReloadGate(undefined, () =>
		{
			throw new Error("no reload expected");
		});
		expect(gate.hold()).toBe(false);
	});

	it("finds the git directory of a checkout, and none outside one", () =>
	{
		const checkout = path.join(gitDir, "checkout");
		const plain = path.join(gitDir, "plain");
		mkdirSync(checkout);
		mkdirSync(plain);
		execFileSync("git", ["init", "--quiet", checkout]);
		// GIT_CEILING_DIRECTORIES keeps git from finding a repository above the temp directory.
		vi.stubEnv("GIT_CEILING_DIRECTORIES", gitDir);
		try
		{
			expect(
				{
					checkout: gitDirOf(checkout),
					plain: gitDirOf(plain),
				},
			).toStrictEqual(
				{
					checkout: execFileSync(
						"git",
						["rev-parse", "--absolute-git-dir"],
						{
							cwd: checkout,
							encoding: "utf8",
						},
					).trim(),
					plain: undefined,
				},
			);
		}
		finally
		{
			vi.unstubAllEnvs();
		}
	});
});
