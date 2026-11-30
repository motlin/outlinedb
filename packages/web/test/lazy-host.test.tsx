// @vitest-environment happy-dom
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";
import type {ComponentType, ReactNode} from "react";
import type {Root} from "react-dom/client";

declare global
{
	// React reads this to know act() wraps every update.
	var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const {act, Component, createElement} = await import("react");
const {createRoot} = await import("react-dom/client");
const {lazyComponent, lazyWhenOpen} = await import("../src/client/lazy-host.js");
const {useOutlineStore} = await import("../src/client/stores/outline.js");

let root: Root | undefined;
let host: HTMLElement | undefined;

beforeAll(() =>
{
	globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () =>
{
	await act(async () =>
	{
		root?.unmount();
		await Promise.resolve();
	});
	host?.remove();
	vi.restoreAllMocks();
});

/** Shows the message of the error its child threw. */
class Boundary extends Component<
	{
		children: ReactNode;
	},
	{
		message: string | null;
	}
>
{
	override state:
	{
		message: string | null;
	} =
	{
		message: null,
	};

	static getDerivedStateFromError(error: Error):
	{
		message: string;
	}
	{
		return {
			message: error.message,
		};
	}

	override render(): ReactNode
	{
		return this.state.message ?? this.props.children;
	}
}

function SettingsBody()
{
	return createElement("p", null, "settings body");
}

/** Runs `change` inside act and lets the lazy module's promise and React's retry flush. */
async function run(change: () => void): Promise<void>
{
	await act(async () =>
	{
		change();
		await new Promise((resolve) =>
		{
			setTimeout(resolve, 0);
		});
	});
}

describe("lazy hosts", () =>
{
	it("fetches the host's module on first open only, and renders it only while open", async () =>
	{
		const load = vi.fn<() => Promise<ComponentType>>(async () => Promise.resolve(SettingsBody));
		const Host = lazyWhenOpen((state) => state.settingsOpen, load);
		const container = document.createElement("div");
		host = container;
		document.body.append(container);
		const seen:
		{
			loads: number;
			html: string;
		}[] = [];
		const snapshot = () =>
		{
			seen.push(
				{
					loads: load.mock.calls.length,
					html: container.innerHTML,
				},
			);
		};

		await run(() =>
		{
			root = createRoot(container);
			root.render(createElement(Host));
		});
		snapshot();
		await run(() =>
		{
			useOutlineStore.getState().openSettings();
		});
		snapshot();
		await run(() =>
		{
			useOutlineStore.getState().closeSettings();
		});
		snapshot();
		await run(() =>
		{
			useOutlineStore.getState().openSettings();
		});
		snapshot();

		expect(seen).toStrictEqual([
			{
				loads: 0,
				html: "",
			},
			{
				loads: 1,
				html: "<p>settings body</p>",
			},
			{
				loads: 1,
				html: "",
			},
			{
				loads: 1,
				html: "<p>settings body</p>",
			},
		]);
	});

	it("hands a failed module load to the error boundary", async () =>
	{
		vi.spyOn(console, "error").mockImplementation(() => {});
		const Host = lazyComponent(async () => Promise.reject(new Error("chunk gone")));
		const container = document.createElement("div");
		host = container;
		document.body.append(container);

		await run(() =>
		{
			root = createRoot(container);
			root.render(createElement(Boundary, null, createElement(Host)));
		});

		expect(container.innerHTML).toBe("chunk gone");
	});
});
