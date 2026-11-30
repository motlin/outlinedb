import {createContext} from "react";

/** Upstream `MX1`: how a section tells the dialog its title, for the Jump to list. */
export const SettingsSectionRegistry = createContext<(title: string) => () => void>(() => () =>
{
});
