// @vitest-environment happy-dom
import {describe, expect, it} from "vite-plus/test";
import {HIDE_SELECTION_CSS} from "../src/client/hooks/use-drag-select.js";

describe("drag-select native selection", () =>
{
	it("hides the native selection with upstream's exact rule, which loses to .content ::selection", () =>
	{
		expect(HIDE_SELECTION_CSS).toBe(
			"\n    ::selection { background: transparent }\n    ::-moz-selection { background: transparent }\n  ",
		);
	});
});
