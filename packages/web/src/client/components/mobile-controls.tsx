import {useQueryClient} from "@tanstack/react-query";
import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {runEditorAction} from "../active-editor.js";
import {activeCommandRegistry} from "../hooks/use-global-keymap.js";
import type {CommandContext} from "../keys/dispatch.js";
import {readNode} from "../node-cache.js";
import {isVisible} from "../popups.js";
import {activeZoomedId, useOutlineStore} from "../stores/outline.js";
import {useUndoStore} from "../undo-history.js";
import type {FaIconKey} from "./fa-icon-defs.js";
import {FaIcon} from "./fa-icons.js";
import {MOBILE_CONTROLS, keyboardInsetOf} from "./mobile-controls-model.js";
import type {MobileControl} from "./mobile-controls-model.js";

export interface MobileControlButton
{
	id: string;
	icon: FaIconKey;
	label: string;
	enabled: boolean;
	onPress: () => void;
}

export interface MobileControlsViewProps
{
	buttons: readonly MobileControlButton[];
	/** Pixels of the layout viewport the on-screen keyboard covers. */
	keyboardInset: number;
	onDismiss: () => void;
}

const BUTTON_CLASS =
	"relative w-3xl min-w-11 h-11 flex items-center justify-center border-r border-solid border-primary last:border-r-0 shrink-0";

/** How far the buttons were scrolled when the toolbar last closed, so it reopens there. */
let savedScrollLeft = 0;

/** Upstream's phone editing toolbar: a scrolling pill of command buttons above the keyboard, and a fixed button that dismisses it. */
export function MobileControlsView({buttons, keyboardInset, onDismiss}: MobileControlsViewProps)
{
	const scroller = useRef<HTMLDivElement>(null);
	useLayoutEffect(() =>
	{
		if (scroller.current !== null)
		{
			scroller.current.scrollLeft = savedScrollLeft;
		}
	}, []);
	return (
		<div
			className="fixed right-0 left-0 bottom-0 -translate-y-l"
			style={
			{
				zIndex: 300,
				bottom: keyboardInset,
			}}
		>
			{/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the press is only kept from taking the editor's focus */}
			<div
				className="mobileControls bg-primary box-border mx-l rounded-pill border border-solid border-primary overflow-hidden flex text-icon"
				onMouseDown={(event) =>
				{
					// Keep the caret, and with it the on-screen keyboard.
					event.preventDefault();
				}}
			>
				<div
					ref={scroller}
					className="px-m flex flex-1 justify-between overflow-x-auto overflow-y-hidden [&::-webkit-scrollbar]:hidden"
					onScroll={(event) =>
					{
						savedScrollLeft = event.currentTarget.scrollLeft;
					}}
				>
					{buttons.map((button) => (
						// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- a touch button that must not take the editor's focus
						<div
							key={button.id}
							// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- upstream draws divs, which have no button styling to undo
							role="button"
							aria-label={button.label}
							aria-disabled={!button.enabled}
							data-command={button.id}
							className={BUTTON_CLASS}
							style={
							{
								opacity: button.enabled ? 1 : 0.2,
							}}
							onClick={() =>
							{
								if (button.enabled)
								{
									button.onPress();
								}
							}}
						>
							<FaIcon icon={button.icon} size="lg" fixedWidth />
						</div>
					))}
				</div>
				{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- a touch button that closes the keyboard */}
				<div
					// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- upstream draws divs, which have no button styling to undo
					role="button"
					aria-label="Hide keyboard"
					data-command="dismiss"
					className="w-3xl min-w-11 h-11 flex flex-col items-center justify-center border-l border-solid border-primary shrink-0"
					onClick={onDismiss}
				>
					<FaIcon icon="fal:keyboard" />
					<FaIcon
						icon="fal:chevron-down"
						style={
						{
							marginTop: -2,
							height: 10,
						}}
					/>
				</div>
			</div>
		</div>
	);
}

function useKeyboardInset(): number
{
	const [inset, setInset] = useState(() => keyboardInsetOf(window.innerHeight, window.visualViewport ?? null));
	useEffect(() =>
	{
		const viewport = window.visualViewport;
		const update = () =>
		{
			setInset(keyboardInsetOf(window.innerHeight, viewport));
		};
		viewport?.addEventListener("resize", update);
		viewport?.addEventListener("scroll", update);
		return () =>
		{
			viewport?.removeEventListener("resize", update);
			viewport?.removeEventListener("scroll", update);
		};
	}, []);
	return inset;
}

function dismissKeyboard(): void
{
	if (document.activeElement instanceof HTMLElement)
	{
		document.activeElement.blur();
	}
}

/** Upstream's rule for a phone: scrolling the page by touch ends the edit, unless a popup is open over it. */
function useDismissOnPageScroll(): void
{
	useEffect(() =>
	{
		let startY = window.scrollY;
		const onStart = () =>
		{
			startY = window.scrollY;
		};
		const onMove = () =>
		{
			if (window.scrollY !== startY && !isVisible())
			{
				dismissKeyboard();
			}
		};
		document.body.addEventListener("touchstart", onStart);
		document.body.addEventListener("touchmove", onMove);
		return () =>
		{
			document.body.removeEventListener("touchstart", onStart);
			document.body.removeEventListener("touchmove", onMove);
		};
	}, []);
}

function EditingControls({nodeId}: {nodeId: string})
{
	const queryClient = useQueryClient();
	const zoomedId = useOutlineStore(activeZoomedId);
	const canUndo = useUndoStore((state) => state.canUndo);
	const canRedo = useUndoStore((state) => state.canRedo);
	const keyboardInset = useKeyboardInset();
	useDismissOnPageScroll();
	const inCodeBlock = readNode(queryClient, nodeId)?.data.layoutMode === "code-block";
	const context: CommandContext =
	{
		items: [nodeId],
		zoomedId,
	};
	const enabled = ({id, editorAction}: MobileControl): boolean =>
	{
		if (id === "undo" || id === "redo")
		{
			return id === "undo" ? canUndo : canRedo;
		}
		return editorAction !== undefined || (activeCommandRegistry()[id]?.available?.(context) ?? true);
	};
	const buttons = MOBILE_CONTROLS.filter((control) => !inCodeBlock || control.inCodeBlock === true).map(
		(control): MobileControlButton => (
		{
			id: control.id,
			icon: control.icon,
			label: control.label,
			enabled: enabled(control),
			onPress: () =>
			{
				if (control.editorAction === undefined)
				{
					activeCommandRegistry()[control.id]?.execute(context);
				}
				else
				{
					runEditorAction(control.editorAction);
				}
			},
		}),
	);
	return <MobileControlsView buttons={buttons} keyboardInset={keyboardInset} onDismiss={dismissKeyboard} />;
}

/** The phone editing toolbar, shown while a bullet's name or note has the caret. */
export function MobileControls()
{
	const nodeId = useOutlineStore((state) => state.editingId ?? state.editingNoteId);
	return nodeId === null ? null : <EditingControls nodeId={nodeId} />;
}
