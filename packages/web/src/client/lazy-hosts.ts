import {lazyComponent, lazyOnceOpened, lazyWhenOpen} from "./lazy-host.js";

// Rarely opened screens load on first use, keeping their code out of the entry chunk every page load parses.
export const AuthApp = lazyComponent(async () => (await import("./auth/auth-pages.js")).AuthApp);
export const ChangesView = lazyComponent(async () => (await import("./components/changes-view.js")).ChangesView);
// ExportDialog fades out after its open flag clears, so it stays mounted once opened.
export const ExportDialog = lazyOnceOpened(
	(state) => state.exportDialogOpen,
	async () => (await import("./components/export-dialog.js")).ExportDialog,
);
export const MirrorsDialogHost = lazyWhenOpen(
	(state) => state.mirrorsDialogNodeId !== null,
	async () => (await import("./components/mirrors-dialog.js")).MirrorsDialogHost,
);
export const ChangelogHost = lazyWhenOpen(
	(state) => state.changelogOpen,
	async () => (await import("./components/changelog-dialog.js")).ChangelogHost,
);
export const Settings = lazyWhenOpen(
	(state) => state.settingsOpen,
	async () => (await import("./components/settings.js")).Settings,
);
export const WorkflowyImportDialogHost = lazyWhenOpen(
	(state) => state.importDialogOpen,
	async () => (await import("./components/workflowy-import-dialog.js")).WorkflowyImportDialogHost,
);
export const PresentationMode = lazyWhenOpen(
	(state) => state.presentationOpen,
	async () => (await import("./components/presentation-mode.js")).PresentationMode,
);
