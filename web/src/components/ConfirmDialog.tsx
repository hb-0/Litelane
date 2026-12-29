import React, { useEffect, useState } from "react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  requireText?: string;
  requireTextLabel?: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = "取消",
  danger = false,
  requireText,
  requireTextLabel,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (open) setTyped("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const trimmedReq = requireText?.trim();
  const canSubmit = !busy && (!trimmedReq || typed.trim() === trimmedReq);

  return (
    <div
      className="modal-overlay"
      style={{ zIndex: 95 }}
      onClick={() => !busy && onCancel()}
    >
      <div
        className="modal confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="confirm-dialog-title" style={danger ? { color: "var(--danger)" } : undefined}>
            {title}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            aria-label="Close"
            onClick={onCancel}
          >
            ✕
          </button>
        </div>
        <p id="confirm-dialog-desc" className="confirm-message">
          {message}
        </p>
        {trimmedReq && (
          <div className="field" style={{ marginTop: 12, marginBottom: 0 }}>
            <label>
              {requireTextLabel ?? `请输入 "${trimmedReq}" 以确认：`}{" "}
              <code className="md-inline-code">{trimmedReq}</code>
            </label>
            <input
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={trimmedReq}
              autoFocus
            />
          </div>
        )}
        <div className="modal-foot">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${danger ? "btn-danger-solid" : "btn-primary"}`}
            disabled={!canSubmit}
            autoFocus={!trimmedReq}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
