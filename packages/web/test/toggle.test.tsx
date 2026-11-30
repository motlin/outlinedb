// @vitest-environment happy-dom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it, vi} from "vite-plus/test";
import {Toggle} from "../src/client/components/toggle.js";

function mount(element: React.ReactElement):
{
	host: HTMLDivElement;
	unmount: () => void;
}
{
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	act(() =>
	{
		root.render(element);
	});
	return {
		host,
		unmount: () =>
		{
			act(() =>
			{
				root.unmount();
			});
			host.remove();
		},
	};
}

describe("Toggle", () =>
{
	it("renders upstream ta4's full-width labelled row with primary and secondary text", () =>
	{
		expect(
			renderToStaticMarkup(
				<Toggle on secondaryText="Shows all matching dates">
					Found Dates
				</Toggle>,
			),
		).toBe(
			'<label class="toggle on inline-flex items-center gap-l\n        w-full justify-between\n        \n        cursor-pointer">' +
				'<div class="min-w-0 flex-1 flex flex-col gap-xs whitespace-normal text-left">' +
				'<div class="text-primary break-words">Found Dates</div>' +
				'<div class="leading-xs text-xs text-tertiary cursor-text">Shows all matching dates</div>' +
				"</div>" +
				'<div class="inline-flex shrink-0 box-border w-[36px] h-[21px] p-[3px] rounded-pill\n        bg-tint">' +
				'<div class="w-[15px] h-[15px] rounded-circle bg-white transition-transform duration-300\n          translate-x-[15px]"></div>' +
				"</div></label>",
		);
	});

	it("ignores clicks when disabled and dims itself", () =>
	{
		const onClick = vi.fn<() => void>();
		const {host, unmount} = mount(<Toggle on={false} disabled onClick={onClick} />);
		const label = host.querySelector<HTMLElement>("label.toggle");
		act(() =>
		{
			label?.click();
		});
		const result =
		{
			calls: onClick.mock.calls,
			dimmed: label?.className.includes("cursor-not-allowed opacity-50"),
		};
		unmount();
		expect(result).toStrictEqual(
			{
				calls: [],
				dimmed: true,
			},
		);
	});

	it("stops a secondary-text click before it reaches the toggle or its parent", () =>
	{
		const onClick = vi.fn<() => void>();
		const parentClick = vi.fn<() => void>();
		const {host, unmount} = mount(
			// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a test parent standing in for a menu row
			<div onClick={parentClick}>
				<Toggle on onClick={onClick} secondaryText="Shows all matching dates">
					Found Dates
				</Toggle>
			</div>,
		);
		const secondary = host.querySelector<HTMLElement>(".cursor-text");
		act(() =>
		{
			secondary?.click();
		});
		const result = [secondary?.textContent, onClick.mock.calls, parentClick.mock.calls];
		unmount();
		expect(result).toStrictEqual(["Shows all matching dates", [], []]);
	});
});
