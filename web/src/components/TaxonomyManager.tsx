import React, { useState } from "react";
import { apiFetch } from "../api";
import { t } from "../i18n";
import type { Lang, ProjectLabel, ProjectModule } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { labelChipStyle } from "./LabelPicker";

const PRESET_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#64748b",
];

interface Props {
  lang: Lang;
  projectId: string;
  modules: ProjectModule[];
  labels: ProjectLabel[];
  onChanged: () => void;
  onError: (msg: string) => void;
}

export const TaxonomyManager: React.FC<Props> = ({
  lang,
  projectId,
  modules,
  labels,
  onChanged,
  onError,
}) => {
  const [modName, setModName] = useState("");
  const [confirmState, setConfirmState] = useState<{
    message: string;
    onConfirm: () => void | Promise<void>;
  } | null>(null);
  const [lblName, setLblName] = useState("");
  const [lblColor, setLblColor] = useState(PRESET_COLORS[0]);
  const [busy, setBusy] = useState(false);

  async function addModule(e: React.FormEvent) {
    e.preventDefault();
    if (!modName.trim()) return;
    setBusy(true);
    onError("");
    try {
      await apiFetch(`/api/projects/${projectId}/modules`, {
        method: "POST",
        body: { name: modName.trim() },
      });
      setModName("");
      onChanged();
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  function deleteModule(m: ProjectModule) {
    setConfirmState({
      message: `${t(lang, "confirmDelete")} (${m.name})`,
      onConfirm: async () => {
        setConfirmState(null);
        onError("");
        try {
          await apiFetch(`/api/modules/${m.id}`, { method: "DELETE" });
          onChanged();
        } catch (err: any) {
          onError(err?.message ?? "Failed");
        }
      },
    });
  }

  async function addLabel(e: React.FormEvent) {
    e.preventDefault();
    if (!lblName.trim()) return;
    setBusy(true);
    onError("");
    try {
      await apiFetch(`/api/projects/${projectId}/labels`, {
        method: "POST",
        body: { name: lblName.trim(), color: lblColor },
      });
      setLblName("");
      onChanged();
    } catch (err: any) {
      onError(err?.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  function deleteLabel(l: ProjectLabel) {
    setConfirmState({
      message: `${t(lang, "confirmDelete")} (${l.name})`,
      onConfirm: async () => {
        setConfirmState(null);
        onError("");
        try {
          await apiFetch(`/api/labels/${l.id}`, { method: "DELETE" });
          onChanged();
        } catch (err: any) {
          onError(err?.message ?? "Failed");
        }
      },
    });
  }

  return (
    <div className="drawer-section" style={{ marginTop: 18 }}>
      <h3><span>{t(lang, "manageTaxonomy")}</span></h3>

      {/* Modules */}
      <div style={{ marginBottom: 14 }}>
        <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
          {t(lang, "modules")} ({modules.length})
        </div>
        <form onSubmit={addModule} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <input
            className="input"
            value={modName}
            onChange={(e) => setModName(e.target.value)}
            placeholder={t(lang, "newModulePlaceholder")}
            maxLength={40}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !modName.trim()}>
            +
          </button>
        </form>
        {modules.length === 0 ? (
          <div className="muted">{t(lang, "noModulesYet")}</div>
        ) : (
          <div className="sprint-chips" style={{ gap: 6 }}>
            {modules.map((m) => (
              <span key={m.id} className="module-chip">
                <span>{m.name}</span>
                {typeof m.item_count === "number" && m.item_count > 0 && (
                  <span className="muted" style={{ fontSize: 11 }}>({m.item_count})</span>
                )}
                <button
                  type="button"
                  className="sprint-chip-remove"
                  title={t(lang, "delete")}
                  onClick={() => void deleteModule(m)}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Labels */}
      <div>
        <div className="muted" style={{ fontWeight: 600, marginBottom: 6 }}>
          {t(lang, "labels")} ({labels.length})
        </div>
        <form onSubmit={addLabel} style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 150 }}
            value={lblName}
            onChange={(e) => setLblName(e.target.value)}
            placeholder={t(lang, "newLabelPlaceholder")}
            maxLength={32}
          />
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            {PRESET_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`color-swatch ${lblColor === c ? "active" : ""}`}
                style={{ background: c }}
                onClick={() => setLblColor(c)}
                aria-label={c}
              />
            ))}
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !lblName.trim()}>
            +
          </button>
        </form>
        {labels.length === 0 ? (
          <div className="muted">{t(lang, "noLabelsYet")}</div>
        ) : (
          <div className="sprint-chips" style={{ gap: 6 }}>
            {labels.map((l) => (
              <span key={l.id} className="label-chip" style={labelChipStyle(l.color)}>
                <span>{l.name}</span>
                {typeof l.item_count === "number" && l.item_count > 0 && (
                  <span style={{ opacity: 0.75, fontSize: 11 }}>({l.item_count})</span>
                )}
                <button
                  type="button"
                  className="sprint-chip-remove"
                  title={t(lang, "delete")}
                  onClick={() => void deleteLabel(l)}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={t(lang, "delete")}
        message={confirmState?.message ?? ""}
        confirmLabel={t(lang, "delete")}
        cancelLabel={t(lang, "cancel")}
        danger
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
