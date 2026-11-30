import type {ReactNode} from "react";
import {FaIcon} from "./fa-icons.js";
import {ButtonMenu} from "./flyout/button-menu.js";
import {MenuItem} from "./flyout/menu-item.js";
import type {FileMenuRow} from "./file-menu-model.js";

const TRIGGER_CLASS =
	" cursor-pointer w-[32px] h-[32px] rounded-pill overflow-hidden bg-primary text-default text-base opacity-75 hover:opacity-95 active:opacity-75 flex items-center justify-center relative ";

/** Upstream's `ButtonMenu.keep-overlay` around the 32px ellipsis pill. Rows act on mousedown, like upstream's `MenuItem`. */
export function FileMenu({nodeId, rows}: {nodeId: string; rows: readonly FileMenuRow[]}): ReactNode
{
	return (
		<ButtonMenu
			for={nodeId}
			className="keep-overlay"
			button={
				<div className={TRIGGER_CLASS}>
					<FaIcon icon="fal:ellipsis-vertical" />
				</div>
			}
		>
			<>
				{rows.map((row) => (
					<MenuItem key={row.label} label={row.label} icon={row.icon} onMouseDown={row.onSelect} />
				))}
			</>
		</ButtonMenu>
	);
}
