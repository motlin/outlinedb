// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {act, createElement} from "react";
import type {ReactNode} from "react";
import {createRoot} from "react-dom/client";
import type {Root} from "react-dom/client";

declare global
{
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

vi.mock("../src/client/hooks/use-account.js", () => (
{
	useAccount: () => null,
}));
vi.mock("../src/client/hooks/use-preferences.js", () => (
{
	useDateSettings: () => (
	{
		dateFormat: "ddd, MMM D",
		timeFormat: "h:mma",
		weekStartDay: 0,
	}),
}));
vi.mock("../src/client/hooks/use-calendar-settings.js", () => (
{
	useCalendarSettings: () => (
	{
		settings:
		{
			foundDates: true,
			dayPrefix: true,
		},
	}),
	useDayPrefix: () => true,
}));
vi.mock("../src/client/navigation.js", () => (
{
	nodeUrl: (nodeId: string) => `/#/${nodeId.slice(-12)}`,
	useNodeNavigation: () => (
	{
		navigateToNode: () =>
		{
		},
	}),
}));
vi.mock(import("../src/client/breadcrumb-layout.js"), async (importOriginal) => (
{
	...(await importOriginal()),
	measureCrumbLabel: (label: string) => label.length * 7,
}));
// The ellipsis flyout's body renders inline, so the test reads its class without hovering.
vi.mock("../src/client/components/flyout/button-menu.js", async () =>
{
	const {createElement: h} = await import("react");
	return {
		ButtonMenu: ({children}: {children: ReactNode}) =>
			h(
				"div",
				{
					className: "menu",
				},
				children,
			),
	};
});

const {LeftCollapsingCrumbs} = await import("../src/client/components/breadcrumbs.js");
const {createBreadcrumbLayout} = await import("../src/client/breadcrumb-layout.js");
const {RESIZE_DEBOUNCE_MS} = await import("../src/client/hooks/use-container-rect.js");

const CRUMBS = [
	{
		id: "sandbox-uuid",
		isRoot: false,
		name: "🧪 Sync sandbox",
	},
	...Array.from(
		{
			length: 8,
		},
		(_, index) => (
		{
			id: `bct${index + 1}-uuid`,
			isRoot: false,
			name: `BCT level ${index + 1} with a fairly long ancestor name for crumb truncation`,
		}),
	),
];

function rect(left: number, width: number): DOMRect
{
	return {
		left,
		width,
		x: left,
		y: 0,
		top: 0,
		right: left + width,
		bottom: 21,
		height: 21,
		toJSON: () => ({}),
	};
}

/** The max-widths upstream's Widget gives the visible crumbs at `width`. */
function expectedMaxWidths(width: number): string[]
{
	const layout = createBreadcrumbLayout(
		{
			minItemWidth: 80,
			threeDotPosition: "left",
		},
		(label) => label.length * 7,
	);
	return layout
		.calculateVisibleItems(
			CRUMBS.map(({id, name}) => (
			{
				id,
				label: name,
			})),
			width,
			[],
		)
		.filter((item) => item.group !== 1)
		.map((item) => `${item.truncateWidth}px`);
}

let root: Root | undefined;

afterEach(() =>
{
	act(() =>
	{
		root?.unmount();
	});
	root = undefined;
	document.body.innerHTML = "";
	vi.restoreAllMocks();
});

describe("LeftCollapsingCrumbs with useProjectClientRect", () =>
{
	it("lays out for the closest .project's width and offsets the overflow menu from the row's left", async () =>
	{
		globalThis.IS_REACT_ACT_ENVIRONMENT = true;
		vi.spyOn(window, "innerWidth", "get").mockReturnValue(800);
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
		{
			return this.classList.contains("project") ? rect(116, 548) : rect(140, 524);
		});
		const project = document.createElement("div");
		project.className = "project";
		document.body.append(project);
		root = createRoot(project);
		act(() =>
		{
			root?.render(
				createElement(
					LeftCollapsingCrumbs,
					{
						crumbs: CRUMBS,
						useProjectClientRect: true,
					},
				),
			);
		});
		await act(async () =>
		{
			await new Promise((resolve) =>
			{
				setTimeout(resolve, RESIZE_DEBOUNCE_MS);
			});
		});
		expect(
			{
				maxWidths: [...project.querySelectorAll<HTMLElement>(".breadcrumbs > a")].map(
					(crumb) => crumb.style.maxWidth,
				),
				overflowClass: project.querySelector(".breadcrumb-overflow-menu")?.className,
			},
		).toStrictEqual(
			{
				maxWidths: expectedMaxWidths(548),
				overflowClass: "max-w-[636px] flex flex-col items-stretch gap-m px-m breadcrumb-overflow-menu",
			},
		);
	});
});
