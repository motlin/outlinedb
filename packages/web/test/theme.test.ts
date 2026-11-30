// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import
{
	applyStrikeThroughCompletedTodos,
	applyTheme,
	clearPrepaintBackground,
	storedTheme,
} from "../src/client/theme-apply.js";
import {fileURLToPath} from "node:url";
import {themeFromAccount} from "../src/client/hooks/use-right-bar-sync.js";

describe("theme apply", () =>
{
	const html = readFileSync(join(import.meta.dirname, "../src/client/index.html"), "utf8");

	function stubColors(): void
	{
		vi.spyOn(globalThis, "getComputedStyle").mockReturnValue(
			{
				getPropertyValue: (name: string) => (name === "--wf-background-primary" ? " #2a3135 " : " #5c6062 "),
			} as CSSStyleDeclaration,
		);
	}

	beforeEach(() =>
	{
		document.body.className = "is-desktop font-system _theme-space";
		document.body.removeAttribute("style");
		localStorage.clear();
	});

	afterEach(() =>
	{
		vi.restoreAllMocks();
	});

	describe("applyTheme", () =>
	{
		it("swaps the body theme class, appends it last, and records the loading colors", () =>
		{
			stubColors();
			const effective = applyTheme("wood", false);
			expect(
				{
					effective,
					className: document.body.className,
					cookie: localStorage.getItem("wire_theme_current"),
					background: localStorage.getItem("loadingBackground"),
					foreground: localStorage.getItem("loadingForeground"),
				},
			).toStrictEqual(
				{
					effective: "wood",
					className: "is-desktop font-system _theme-wood",
					cookie: "wood",
					background: "#2a3135",
					foreground: "#5c6062",
				},
			);
		});

		it("strips every theme class wherever it sits and keeps single spaces", () =>
		{
			document.body.className = "is-desktop _theme-foo font-system";
			applyTheme("dark", false);
			expect(document.body.className).toBe("is-desktop font-system _theme-dark");
		});

		it("resolves system from the OS preference and falls back to default for unknown names", () =>
		{
			const results = [applyTheme("system", true), applyTheme("system", false), applyTheme("bogus", true)];
			expect(
				{
					results,
					className: document.body.className,
				},
			).toStrictEqual(
				{
					results: ["dark", "default", "default"],
					className: "is-desktop font-system _theme-default",
				},
			);
		});
	});

	describe("applyStrikeThroughCompletedTodos", () =>
	{
		it("sets upstream's html attribute when on and removes it when off", () =>
		{
			applyStrikeThroughCompletedTodos(true);
			const on = document.documentElement.getAttribute("data-strike-through-completed-todos");
			applyStrikeThroughCompletedTodos(false);
			expect(
				{
					on,
					off: document.documentElement.hasAttribute("data-strike-through-completed-todos"),
				},
			).toStrictEqual(
				{
					on: "",
					off: false,
				},
			);
		});
	});

	describe("clearPrepaintBackground", () =>
	{
		it("removes the inline pre-paint background", () =>
		{
			document.body.style.background = "#2a3135";
			applyTheme("dark", true);
			clearPrepaintBackground();
			expect(document.body.style.background).toBe("");
		});
	});

	describe("storedTheme", () =>
	{
		it("migrates light to default and keeps registered names", () =>
		{
			expect(["light", "dark", "system", "hacker", "bogus", null].map((raw) => storedTheme(raw))).toStrictEqual([
				"default",
				"dark",
				"system",
				"hacker",
				"system",
				"system",
			]);
		});
	});

	/** Run the inline script; happy-dom does not execute script elements. */
	function runScript(script: string): void
	{
		// oxlint-disable-next-line no-implied-eval
		new Function(script)();
	}

	describe("index.html pre-paint script", () =>
	{
		const script = /<body[^>]*>\s*<script>([\s\S]*?)<\/script>/u.exec(html)?.[1] ?? "";
		const colorScript =
			/<script>((?:(?!<\/script>)[\s\S])*loadingForeground[\s\S]*?)<\/script>/u.exec(html)?.[1] ?? "";

		it("names the stored keys, with the theme class first in body and the colors after the loading screen", () =>
		{
			expect(
				{
					themeKeys: ["wire_theme_current", "loadingBackground"].map((key) => script.includes(key)),
					colorKeys: ["loadingBackground", "loadingForeground"].map((key) => colorScript.includes(key)),
					colorsAfterScreen: html.indexOf('<div id="loadingScreen">') < html.indexOf("loadingForeground"),
				},
			).toStrictEqual(
				{
					themeKeys: [true, false],
					colorKeys: [true, true],
					colorsAfterScreen: true,
				},
			);
		});

		it("adds the stored theme class, the stored background and the loading screen color", () =>
		{
			localStorage.setItem("wire_theme_current", "dark");
			localStorage.setItem("loadingBackground", "#2a3135");
			localStorage.setItem("loadingForeground", "#5c6062");
			document.body.className = "is-desktop font-system";
			const screen = document.createElement("div");
			screen.id = "loadingScreen";
			document.body.append(screen);
			runScript(script);
			runScript(colorScript);
			expect(
				{
					className: document.body.className,
					background: document.body.style.background,
					screenColor: screen.style.color,
				},
			).toStrictEqual(
				{
					className: "is-desktop font-system _theme-dark",
					background: "#2a3135",
					screenColor: "#5c6062",
				},
			);
			screen.remove();
		});

		it("resolves the OS preference on a first visit", () =>
		{
			document.body.className = "is-desktop font-system";
			vi.stubGlobal("matchMedia", () => (
			{
				matches: true,
			}));
			runScript(script);
			expect(document.body.className).toBe("is-desktop font-system _theme-dark");
			vi.unstubAllGlobals();
		});
	});
});

describe("theme following", () =>
{
	function read(path: string): string
	{
		return readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
	}

	const styles = read("../src/client/styles.css");

	describe("account theme adoption", () =>
	{
		it("adopts any registered account theme and ignores unknown or missing ones", () =>
		{
			expect(
				["space", "default", "system", "one_dark", "bogus", null].map((name) => themeFromAccount(name)),
			).toStrictEqual(["space", "default", "system", "one_dark", null, null]);
		});
	});

	describe("stylesheet load order", () =>
	{
		it("evaluates every app stylesheet before the theme store reads computed colors", () =>
		{
			const main = read("../src/client/main.tsx");
			const appStyles = read("../src/client/app-styles.ts");
			expect(
				{
					mainFirstImport: main.split("\n")[0],
					appCssImports: read("../src/client/app.tsx").match(/^import "\.\/.*\.css";$/gmu),
					appStylesImports: appStyles.match(/^import "[^"]+";$/gmu),
				},
			).toStrictEqual(
				{
					mainFirstImport: 'import "./app-styles.js";',
					appCssImports: null,
					appStylesImports: [
						'import "./auth/auth.css";',
						'import "./reset.css";',
						'import "./wf-tailwind.css";',
						'import "./styles.css";',
						'import "./fonts.css";',
						'import "./zen-mode.css";',
						'import "./themes/hacker.css";',
						'import "./themes/space.css";',
						'import "./themes/steel.css";',
						'import "./themes/vintage.css";',
						'import "./themes/wood.css";',
						'import "./themes/neo.css";',
						'import "./themes/catppuccin.css";',
						'import "./themes/moon.css";',
						'import "./themes/robot.css";',
						'import "./themes/glass.css";',
						'import "./themes/chocolate.css";',
						'import "./themes/matcha.css";',
						'import "./themes/one_dark.css";',
					],
				},
			);
		});
	});

	describe("dead theme selector css", () =>
	{
		it("is gone, with the old settings theme buttons", () =>
		{
			expect([styles.includes(".theme-selector"), styles.includes(".settings-theme-button")]).toStrictEqual([
				false,
				false,
			]);
		});
	});
});
