/** The window parts the reload reads, so tests can hand it a fake. */
export interface ReloadWindow
{
	addEventListener(type: "error", listener: (event: {error: unknown}) => void): void;
	location:
	{
		reload(): void;
	};
	console:
	{
		info(...args: unknown[]): void;
	};
}

/** The part of import.meta.hot the reload listens on. */
export interface UpdateEvents
{
	on(event: "vite:beforeUpdate", listener: () => void): void;
}

/**
 * Dev only: reload a page whose modules failed to link against an export their dependency does not have yet, as when an editor or agent changes an export and its importers one file at a time and Vite reloads between the writes. None of the page's modules ran, so none registered for HMR and later updates pass it by; it reloads on the next update Vite sends instead, the way Vite's own client reloads a page showing its error overlay. Each reload answers a new file change, so a truly missing export leaves the page blank rather than looping. Git checkouts and rebases never get here: the git-reload-gate Vite plugin holds reloads until git has written every file.
 */
export function installStaleModuleReload(win: ReloadWindow, hot: UpdateEvents): void
{
	let stale = false;
	win.addEventListener("error", ({error}) =>
	{
		if (stale || !(error instanceof SyntaxError) || !error.message.includes("does not provide an export named"))
		{
			return;
		}
		stale = true;
		win.console.info("[stale-module-reload] a module failed to link; the page reloads on the next file change");
	});
	hot.on("vite:beforeUpdate", () =>
	{
		if (stale)
		{
			win.location.reload();
		}
	});
}
