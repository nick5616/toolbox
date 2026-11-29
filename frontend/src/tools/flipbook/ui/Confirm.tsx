/** A confirm sheet (palette replace, clear layer on all frames, delete a flipbook). */
import type { ReactNode } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

export interface ConfirmProps {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

export function Confirm({ title, body, confirmLabel, danger, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      width={380}
      actions={
        <>
          <Button tip="Close without changing anything" data-autofocus="" onClick={onCancel}>
            Cancel
          </Button>
          <Button tip={confirmLabel} variant={danger ? "danger" : "primary"} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {body ? <div>{body}</div> : null}
    </Dialog>
  );
}
