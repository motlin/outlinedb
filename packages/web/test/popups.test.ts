import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	anotherPopupOpened,
	currentTarget,
	is,
	isVisible,
	lock,
	pop,
	requestClose,
	resetPopupsForTests,
	snapshot,
	tryPop,
	unlock,
	unpop,
} from "../src/client/popups.js";

beforeEach(() =>
{
	vi.useFakeTimers();
	resetPopupsForTests();
});

afterEach(() =>
{
	resetPopupsForTests();
	vi.useRealTimers();
});

describe("popup registry", () =>
{
	it("starts empty", () =>
	{
		expect(
			{
				snapshot: snapshot(),
				visible: isVisible(),
			},
		).toStrictEqual(
			{
				snapshot:
				{
					id: undefined,
					locked: false,
				},
				visible: false,
			},
		);
	});

	it("pop replaces the current popup", () =>
	{
		pop("CTX_MENU_POPUP");
		pop("COLORS_POPUP");
		expect(snapshot()).toStrictEqual(
			{
				id: "COLORS_POPUP",
				locked: false,
			},
		);
	});

	it("tryPop refuses while a different popup is current and accepts the same id", () =>
	{
		pop("CTX_MENU_POPUP");
		const refused = tryPop("COLORS_POPUP");
		const same = tryPop("CTX_MENU_POPUP");
		expect(
			{
				refused,
				same,
				snapshot: snapshot(),
			},
		).toStrictEqual(
			{
				refused: false,
				same: true,
				snapshot:
				{
					id: "CTX_MENU_POPUP",
					locked: false,
				},
			},
		);
	});

	it("unpop of a different id leaves the slot, and unpop() clears it", () =>
	{
		pop("CTX_MENU_POPUP");
		const other = unpop("COLORS_POPUP");
		const kept = snapshot();
		const cleared = unpop();
		expect(
			{
				other,
				kept,
				cleared,
				after: snapshot(),
			},
		).toStrictEqual(
			{
				other: false,
				kept:
				{
					id: "CTX_MENU_POPUP",
					locked: false,
				},
				cleared: true,
				after:
				{
					id: undefined,
					locked: false,
				},
			},
		);
	});

	it("requestClose clears the slot after the delay", () =>
	{
		pop("CTX_MENU_POPUP");
		requestClose("CTX_MENU_POPUP", 150);
		const before = snapshot().id;
		vi.advanceTimersByTime(150);
		expect(
			{
				before,
				after: snapshot().id,
			},
		).toStrictEqual(
			{
				before: "CTX_MENU_POPUP",
				after: undefined,
			},
		);
	});

	it("requestClose is skipped when the popup is locked", () =>
	{
		pop("CTX_MENU_POPUP");
		requestClose("CTX_MENU_POPUP", 150);
		lock("CTX_MENU_POPUP");
		vi.advanceTimersByTime(200);
		expect(snapshot()).toStrictEqual(
			{
				id: "CTX_MENU_POPUP",
				locked: true,
			},
		);
	});

	it("requestClose is skipped when the slot changed in between", () =>
	{
		pop("CTX_MENU_POPUP");
		requestClose("CTX_MENU_POPUP", 150);
		pop("COLORS_POPUP");
		vi.advanceTimersByTime(200);
		expect(snapshot()).toStrictEqual(
			{
				id: "COLORS_POPUP",
				locked: false,
			},
		);
	});

	it("a mismatched requestClose does not cancel the current popup's pending close", () =>
	{
		pop("CTX_MENU_POPUP");
		requestClose("CTX_MENU_POPUP", 150);
		requestClose("TAG_COLOR_TEASER_POPUP", 0);
		vi.advanceTimersByTime(200);
		expect(snapshot()).toStrictEqual(
			{
				id: undefined,
				locked: false,
			},
		);
	});

	it("requestClose on an empty slot does not close a popup opened afterwards", () =>
	{
		requestClose("CTX_MENU_POPUP", 0);
		pop("CTX_MENU_POPUP");
		vi.advanceTimersByTime(10);
		expect(snapshot()).toStrictEqual(
			{
				id: "CTX_MENU_POPUP",
				locked: false,
			},
		);
	});

	it("unlock lets a later requestClose clear the slot, and lock() without an id locks the current popup", () =>
	{
		pop("CTX_MENU_POPUP");
		lock("CTX_MENU_POPUP");
		unlock("CTX_MENU_POPUP");
		requestClose("CTX_MENU_POPUP", 0);
		vi.advanceTimersByTime(10);
		const closed = snapshot();
		pop("COLORS_POPUP");
		lock();
		const lockedSnapshot = snapshot();
		unlock();
		expect(
			{
				closed,
				lockedSnapshot,
				unlocked: snapshot(),
			},
		).toStrictEqual(
			{
				closed:
				{
					id: undefined,
					locked: false,
				},
				lockedSnapshot:
				{
					id: "COLORS_POPUP",
					locked: true,
				},
				unlocked:
				{
					id: "COLORS_POPUP",
					locked: false,
				},
			},
		);
	});

	it("currentTarget is the popped element until unpop", () =>
	{
		const el =
		{
			name: "target",
		};
		pop("CTX_MENU_POPUP", el);
		const popped = currentTarget();
		unpop();
		expect(
			{
				popped,
				after: currentTarget(),
			},
		).toStrictEqual(
			{
				popped: el,
				after: undefined,
			},
		);
	});

	it("anotherPopupOpened is false for the current id and true for any other", () =>
	{
		pop("CTX_MENU_POPUP");
		expect(
			{
				self: anotherPopupOpened("CTX_MENU_POPUP"),
				other: anotherPopupOpened("TAG_COLOR_TEASER_POPUP"),
				is: is("CTX_MENU_POPUP"),
			},
		).toStrictEqual(
			{
				self: false,
				other: true,
				is: true,
			},
		);
	});
});
