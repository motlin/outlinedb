import {describe, expect, it} from "vite-plus/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {TippyRoot, TooltipBox} from "../src/client/components/tooltip.js";
import
{
	ariaDescribedBy,
	createTooltipController,
	tooltipEscaped,
	tooltipPosition,
} from "../src/client/components/tooltip-model.js";
import {cssBlock, hasSelector} from "./helpers/css-block.js";

const styles = readFileSync(fileURLToPath(new URL("../src/client/styles.css", import.meta.url)), "utf8");

describe("TooltipBox", () =>
{
	it("marks an escaped box with data-escaped and offsets the arrow", () =>
	{
		expect(
			renderToStaticMarkup(
				createElement(
					TooltipBox,
					{
						content: "Home",
						state: "visible",
						arrowX: 25.5,
						escaped: true,
					},
				),
			),
		).toBe(
			'<div class="tippy-box wf-helper tooltip text-xs shadow-md undefined" data-state="visible" tabindex="-1" data-animation="fade" role="tooltip" style="max-width:350px;transition-duration:300ms" data-placement="bottom" data-escaped=""><div class="tippy-content" data-state="visible" style="transition-duration:300ms"><div>Home</div></div><div class="tippy-arrow" style="position:absolute;left:0;transform:translate3d(25.5px, 0px, 0px)"></div></div>',
		);
	});

	it("renders upstream's tippy box with content and shortcut as one text node", () =>
	{
		expect(
			renderToStaticMarkup(
				createElement(
					TooltipBox,
					{
						content: "Today",
						shortcut: "⌃T",
						state: "visible",
					},
				),
			),
		).toBe(
			'<div class="tippy-box wf-helper tooltip text-xs shadow-md undefined" data-state="visible" tabindex="-1" data-animation="fade" role="tooltip" style="max-width:350px;transition-duration:300ms" data-placement="bottom"><div class="tippy-content" data-state="visible" style="transition-duration:300ms"><div>Today ⌃T</div></div><div class="tippy-arrow" style="position:absolute;left:0;transform:translate3d(0px, 0px, 0px)"></div></div>',
		);
	});

	it("omits the shortcut suffix when there is none", () =>
	{
		expect(
			renderToStaticMarkup(
				createElement(
					TooltipBox,
					{
						content: "Present",
						state: "hidden",
					},
				),
			),
		).toBe(
			'<div class="tippy-box wf-helper tooltip text-xs shadow-md undefined" data-state="hidden" tabindex="-1" data-animation="fade" role="tooltip" style="max-width:350px;transition-duration:300ms" data-placement="bottom"><div class="tippy-content" data-state="hidden" style="transition-duration:300ms"><div>Present</div></div><div class="tippy-arrow" style="position:absolute;left:0;transform:translate3d(0px, 0px, 0px)"></div></div>',
		);
	});
});

function tooltipHarness(canShow = true)
{
	let now = 0;
	let timers:
	{
		id: number;
		at: number;
		fn: () => void;
	}[] = [];
	let nextId = 1;
	const shown: boolean[] = [];
	const controller = createTooltipController(
		{
			delay: 300,
			setTimeout: (fn, ms) =>
			{
				const id = nextId++;
				timers.push(
					{
						id,
						at: now + ms,
						fn,
					},
				);
				return id;
			},
			clearTimeout: (id) =>
			{
				timers = timers.filter((timer) => timer.id !== id);
			},
			onChange: (visible) =>
			{
				shown.push(visible);
			},
		},
	);
	return {
		enter: () =>
		{
			controller.enter(canShow);
		},
		leave: () =>
		{
			controller.leave();
		},
		shown,
		advance(ms: number)
		{
			now += ms;
			const due = timers.filter((timer) => timer.at <= now);
			timers = timers.filter((timer) => timer.at > now);
			for (const timer of due)
			{
				timer.fn();
			}
		},
	};
}

describe("createTooltipController (IconButton hover)", () =>
{
	it("shows the tippy box 300ms after hover, not before, and hides on leave", () =>
	{
		const h = tooltipHarness();
		h.enter();
		h.advance(299);
		const before = [...h.shown];
		h.advance(1);
		const after = [...h.shown];
		h.leave();
		expect(
			{
				before,
				after,
				left: h.shown,
			},
		).toStrictEqual(
			{
				before: [],
				after: [true],
				left: [true, false],
			},
		);
	});

	it("never shows when leaving before the delay", () =>
	{
		const h = tooltipHarness();
		h.enter();
		h.advance(200);
		h.leave();
		h.advance(500);
		expect(h.shown).toStrictEqual([false]);
	});

	it("never shows when disabled or without a fine hover pointer", () =>
	{
		const h = tooltipHarness(false);
		h.enter();
		h.advance(1000);
		expect(h.shown).toStrictEqual([]);
	});
});

describe("tooltipPosition", () =>
{
	it("centers the box 10px below the trigger, arrow at the trigger centre", () =>
	{
		expect(
			tooltipPosition(
				{
					left: 971,
					width: 36,
					bottom: 42,
				},
				60,
				1272,
			),
		).toStrictEqual(
			{
				top: 52,
				x: 959,
				arrowX: 30,
			},
		);
	});

	it("clamps 5px inside the left edge (tippy preventOverflow padding)", () =>
	{
		expect(
			tooltipPosition(
				{
					left: 0,
					width: 36,
					bottom: 42,
				},
				100,
				1272,
			),
		).toStrictEqual(
			{
				top: 52,
				x: 5,
				arrowX: 13,
			},
		);
	});

	it("clamps 5px inside the clientWidth right edge, like upstream's New pane tooltip", () =>
	{
		expect(
			tooltipPosition(
				{
					left: 1461,
					width: 36,
					bottom: 42,
				},
				98,
				1505,
			),
		).toStrictEqual(
			{
				top: 52,
				x: 1402,
				arrowX: 77,
			},
		);
	});

	it("centres the arrow against the box's integer clientWidth, as popper's arrow modifier does", () =>
	{
		expect(
			tooltipPosition(
				{
					left: 1461,
					width: 36,
					bottom: 42,
				},
				97.6,
				1505,
				{
					devicePixelRatio: 2,
					boxClientWidth: 98,
				},
			),
		).toStrictEqual(
			{
				top: 52,
				x: 1402.5,
				arrowX: 77,
			},
		);
	});

	it("applies skidding before the clamp, keeps the arrow 3px inside the box and rounds to device pixels", () =>
	{
		const trigger =
		{
			left: 100.3,
			width: 36,
			bottom: 42,
		};
		expect([
			tooltipPosition(
				trigger,
				60,
				1272,
				{
					skidding: -10,
					devicePixelRatio: 2,
				},
			),
			tooltipPosition(
				trigger,
				60,
				1272,
				{
					skidding: -40,
					devicePixelRatio: 2,
				},
			),
		]).toStrictEqual([
			{
				top: 52,
				x: 78.5,
				arrowX: 40,
			},
			{
				top: 52,
				x: 48.5,
				arrowX: 57,
			},
		]);
	});
});

describe("tooltipEscaped (popper hide modifier)", () =>
{
	it("is true when the box lies fully outside the trigger's clipping rect, as below the breadcrumbs", () =>
	{
		expect([
			tooltipEscaped(
				{
					top: 52,
					left: 68.5,
					width: 50.9,
					height: 20.6,
				},
				{
					top: 6,
					left: 76,
					right: 1024,
					bottom: 42,
				},
			),
			tooltipEscaped(
				{
					top: 52,
					left: 1402,
					width: 98,
					height: 20.6,
				},
				{
					top: 0,
					left: 0,
					right: 1505,
					bottom: 743,
				},
			),
		]).toStrictEqual([true, false]);
	});
});

describe("ariaDescribedBy (tippy aria content)", () =>
{
	it("appends the tippy id while visible and removes only it on hide", () =>
	{
		expect([
			ariaDescribedBy(undefined, "tippy-4", true),
			ariaDescribedBy("hint", "tippy-4", true),
			ariaDescribedBy("hint", "tippy-4", false),
			ariaDescribedBy(undefined, "tippy-4", false),
		]).toStrictEqual(["tippy-4", "hint tippy-4", "hint", undefined]);
	});
});

describe("TippyRoot", () =>
{
	it("renders upstream's popper-positioned root with its tippy id", () =>
	{
		expect(
			renderToStaticMarkup(
				createElement(
					TippyRoot,
					{
						id: "tippy-4",
						x: 1402.5,
						y: 52,
					},
				),
			),
		).toBe(
			'<div data-tippy-root="" id="tippy-4" style="pointer-events:none;z-index:9999;visibility:visible;position:absolute;inset:0px auto auto 0px;margin:0;transform:translate3d(1402.5px, 52px, 0px)"></div>',
		);
	});
});

describe("tooltip CSS", () =>
{
	it("uses upstream's .tooltip rule verbatim", () =>
	{
		expect(cssBlock(styles, ".tooltip")).toStrictEqual(
			{
				padding: "var(--wf-space-s) var(--wf-space-m)",
				"border-radius": "var(--wf-radius-s)",
				background: "var(--wf-background-primary)",
			},
		);
	});

	it("defines local tippy basics", () =>
	{
		expect(cssBlock(styles, ".tippy-box")).toStrictEqual(
			{
				position: "relative",
				color: "var(--wf-text-primary)",
				"white-space": "nowrap",
				"transition-property": "opacity",
			},
		);
		expect(cssBlock(styles, '.tippy-box[data-state="hidden"]')).toStrictEqual(
			{
				opacity: "0",
			},
		);
	});

	it("drops the old arrow, shortcut, content, and trigger rules", () =>
	{
		expect(hasSelector(styles, /\.tooltip-(arrow|shortcut|content|trigger)\b/u)).toBe(false);
	});
});
