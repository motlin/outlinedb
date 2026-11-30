import {useEffect} from "react";

/** Upstream `Gr4`: lock page scroll with an inline body overflow (the `scroll.disable.*` config hooks have no handlers on web). */
export function preventScroll(): void
{
	document.body.style.overflow = "hidden";
}

/** Upstream `GV1`: clear the inline body overflow. */
export function allowScroll(): void
{
	document.body.style.overflow = "";
}

/** Upstream `WF.Scroll.usePrevent` (`qr4`): not reference-counted, so any inactive caller or cleanup unlocks. */
export function usePreventScroll(active: boolean): void
{
	useEffect(() =>
	{
		if (active)
		{
			preventScroll();
		}
		else
		{
			allowScroll();
		}
		return allowScroll;
	}, [active]);
}
