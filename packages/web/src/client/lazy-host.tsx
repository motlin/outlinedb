import {useEffect, useState} from "react";
import type {ComponentType, ReactNode} from "react";
import {useOutlineStore} from "./stores/outline.js";

type OutlineStoreState = ReturnType<typeof useOutlineStore.getState>;

/** The component a lazy host's module exports, loaded once, or the error its load failed with. */
type Loaded =
	|
	  {
			component: ComponentType;
	  }
	|
	  {
			error: unknown;
	  };

/**
 * Loads a host component's module on first want and renders it once loaded. Not React.lazy: a lazy component suspends, and React holds back revealing a suspended boundary's content for its 300 ms fallback throttle, which a dialog opened from a click would wait out on every first open.
 */
function lazyLoader(load: () => Promise<ComponentType>): (wanted: boolean) => ReactNode
{
	let loaded: Loaded | undefined;
	let pending: Promise<Loaded> | undefined;
	const fetchOnce = async (): Promise<Loaded> =>
	{
		pending ??= load().then(
			(component) => (
			{
				component,
			}),
			(error: unknown) => (
			{
				error,
			}),
		);
		loaded = await pending;
		return loaded;
	};
	return function useLazyHost(wanted: boolean): ReactNode
	{
		const [current, setCurrent] = useState(loaded);
		useEffect(() =>
		{
			let live = wanted && current === undefined;
			const settle = async () =>
			{
				const result = await fetchOnce();
				if (live)
				{
					setCurrent(result);
				}
			};
			if (live)
			{
				void settle();
			}
			return () =>
			{
				live = false;
			};
		}, [wanted, current]);
		if (current !== undefined && "error" in current)
		{
			// A chunk that failed to load (a deploy replaced it, the network dropped) reaches the error boundary, as a failed React.lazy would.
			throw current.error;
		}
		if (!wanted || current === undefined)
		{
			return null;
		}
		const Host = current.component;
		return <Host />;
	};
}

/** A component whose module loads on first render, so it stays out of the entry chunk. It renders nothing until then. */
export function lazyComponent(load: () => Promise<ComponentType>): ComponentType
{
	const useLazyHost = lazyLoader(load);
	return function LazyComponent(): ReactNode
	{
		return useLazyHost(true);
	};
}

/** A rarely opened host (a dialog, an overlay) that renders, and on first open fetches its module, only while `isOpen` selects true from the outline store. Closed, it costs one store subscription and none of the host's code. */
export function lazyWhenOpen(
	isOpen: (state: OutlineStoreState) => boolean,
	load: () => Promise<ComponentType>,
): ComponentType
{
	const useLazyHost = lazyLoader(load);
	return function LazyWhenOpen(): ReactNode
	{
		return useLazyHost(useOutlineStore(isOpen));
	};
}

/** Like `lazyWhenOpen`, but once opened the host stays rendered, for a host that outlives its open flag to play an exit animation and renders nothing on its own while closed. */
export function lazyOnceOpened(
	isOpen: (state: OutlineStoreState) => boolean,
	load: () => Promise<ComponentType>,
): ComponentType
{
	const useLazyHost = lazyLoader(load);
	return function LazyOnceOpened(): ReactNode
	{
		const open = useOutlineStore(isOpen);
		const [opened, setOpened] = useState(open);
		if (open && !opened)
		{
			setOpened(true);
		}
		return useLazyHost(opened);
	};
}
