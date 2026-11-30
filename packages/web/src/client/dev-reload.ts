import {installStaleModuleReload} from "./stale-module-reload.js";

if (import.meta.hot)
{
	installStaleModuleReload(window, import.meta.hot);
}
