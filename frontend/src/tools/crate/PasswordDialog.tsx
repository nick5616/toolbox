import { useState } from "react";
import { Field, IconButton, Modal, TextField } from "@/components";
import styles from "./CrateView.module.css";

export interface PasswordDialogProps {
  /** The archive's file name. */
  name: string;
  /** "wrong" after a failed try; "needed" the first time. */
  problem: "needed" | "wrong";
  busy: boolean;
  /** Tries the password; the dialog stays open until the caller closes it. */
  onSubmit: (password: string) => void;
  onClose: () => void;
}

/**
 * Asks for an archive's password. It lives only in this component's state
 * until it is handed to `CrateService.SetPassword`; nothing is stored.
 */
export function PasswordDialog({ name, problem, busy, onSubmit, onClose }: PasswordDialogProps) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const submit = () => {
    if (password !== "" && !busy) onSubmit(password);
  };
  return (
    <Modal title="Password needed" confirmLabel={busy ? "Opening…" : "Open"} confirmDisabled={password === "" || busy} onConfirm={submit} onClose={onClose}>
      <div className={styles.dialogBody}>
        <p className={styles.note}>
          <strong data-tip={name}>{name}</strong> is password-protected. The password is used only to open it, and is forgotten when you close it.
        </p>
        <Field label="Password" error={problem === "wrong" ? "That password didn't open it." : undefined}>
          {(c) => (
            <TextField
              id={c.id}
              aria-describedby={c["aria-describedby"]}
              aria-invalid={c["aria-invalid"]}
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={password}
              invalid={problem === "wrong"}
              onChange={(e) => setPassword(e.target.value)}
              trailing={<IconButton size="sm" icon={show ? "eye-off" : "eye"} label={show ? "Hide the password" : "Show the password"} pressed={show} onClick={() => setShow((s) => !s)} />}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
