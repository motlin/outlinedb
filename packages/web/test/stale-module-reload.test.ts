import {describe, expect, it} from "vite-plus/test";
import {installStaleModuleReload} from "../src/client/stale-module-reload.js";

type ErrorListener = (event: {error: unknown}) => void;

/** A page whose error events and Vite update events the test fires, and whose reloads and console lines are recorded. */
function fakePage()
{
	const errorListeners: ErrorListener[] = [];
	const updateListeners: (() => void)[] = [];
	const logged: unknown[][] = [];
	let reloads = 0;
	installStaleModuleReload(
		{
			addEventListener(_type, listener)
			{
				errorListeners.push(listener);
			},
			location:
			{
				reload()
				{
					reloads += 1;
				},
			},
			console:
			{
				info(...args)
				{
					logged.push(args);
				},
			},
		},
		{
			on(_event, listener)
			{
				updateListeners.push(listener);
			},
		},
	);
	return {
		fail(error: unknown)
		{
			for (const listener of errorListeners)
			{
				listener(
					{
						error,
					},
				);
			}
		},
		update()
		{
			for (const listener of updateListeners)
			{
				listener();
			}
		},
		state: () => (
		{
			reloads,
			logged,
		}),
	};
}

const LINK_ERROR = new SyntaxError(
	"The requested module '/components/left-bar-files-list.tsx?t=1' does not provide an export named 'FilesListArrow'",
);

describe("the dev-only stale module reload", () =>
{
	it("waits for the next file change after a module fails to link, then reloads once for it", () =>
	{
		const page = fakePage();
		page.update();
		const beforeFailure = page.state().reloads;
		page.fail(LINK_ERROR);
		page.fail(LINK_ERROR);
		const failed = page.state().reloads;
		page.update();
		expect(
			{
				beforeFailure,
				failed,
				after: page.state(),
			},
		).toStrictEqual(
			{
				beforeFailure: 0,
				failed: 0,
				after:
				{
					reloads: 1,
					logged: [
						["[stale-module-reload] a module failed to link; the page reloads on the next file change"],
					],
				},
			},
		);
	});

	it("ignores errors that are not a failed module link", () =>
	{
		const page = fakePage();
		page.fail(new TypeError("x is undefined"));
		page.fail(new SyntaxError("Unexpected token '<'"));
		page.update();
		expect(page.state()).toStrictEqual(
			{
				reloads: 0,
				logged: [],
			},
		);
	});
});
