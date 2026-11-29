import {answerConfirm, dismissAlert, useAlertStore, useConfirmStore} from "../alert.js";
import {Button} from "./button.js";
import {DialogCloseButton, DialogShell, DialogTitle} from "./dialog-shell.js";

/** Upstream's alert: a titled dialog with a message, closed by its X or Escape. */
export function AlertDialogView({title, message, onClose}: {title: string; message: string; onClose: () => void})
{
	return (
		<DialogShell onClose={onClose}>
			<DialogTitle>{title}</DialogTitle>
			<div className="text-base leading-base ">{message}</div>
			<DialogCloseButton onClose={onClose} />
		</DialogShell>
	);
}

/**
 * Upstream `WF.AppDialogs.confirm` (`BE4`, shown as a roadblock with no close button): title, paragraph, then Cancel
 * (esc) and the primary confirm button (return). Neither the scrim nor the X closes it.
 */
export function ConfirmDialogView({
	title,
	message,
	confirmLabel,
	onAnswer,
}: {
	title: string;
	message: string;
	confirmLabel: string;
	onAnswer: (confirmed: boolean) => void;
})
{
	return (
		<DialogShell>
			<div className="dialog-content">
				<DialogTitle>{title}</DialogTitle>
				<div className="text-s leading-s paragraph">{message}</div>
				<div className="flex mt-l justify-end gap-ml mobile:flex-col-reverse mobile:gap-l">
					<Button
						variant="secondary"
						large
						shortcut="esc"
						onClick={() =>
						{
							onAnswer(false);
						}}
					>
						Cancel
					</Button>
					<Button
						variant="primary"
						large
						shortcut="return"
						onClick={() =>
						{
							onAnswer(true);
						}}
					>
						{confirmLabel}
					</Button>
				</div>
			</div>
		</DialogShell>
	);
}

/** Shows whatever `showAlert` or `confirmAction` last asked for. */
export function AlertDialog()
{
	const alert = useAlertStore((state) => state.alert);
	const confirm = useConfirmStore((state) => state.confirm);
	if (confirm !== null)
	{
		return (
			<ConfirmDialogView
				title={confirm.title}
				message={confirm.message}
				confirmLabel={confirm.confirmLabel}
				onAnswer={answerConfirm}
			/>
		);
	}
	return alert === null ? null : (
		<AlertDialogView title={alert.title} message={alert.message} onClose={dismissAlert} />
	);
}
