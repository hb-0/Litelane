import React, { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { Lang, ProjectLabel } from "../types";

export function labelChipStyle(color: string): React.CSSProperties {
  const safe = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#3b82f6";
  return {
    background: `color-mix(in srgb, ${safe} 16%, transparent)`,
    color: safe,
    border: `1px solid color-mix(in srgb, ${safe} 36%, transparent)`,
  };
}

interface Props {
  lang: Lang;
  labels: ProjectLabel[];
  value: string[];
  disabled?: boolean;
  align?: "left" | "right";
  onChange: (nextIds: string[]) => void;
}

export const LabelPicker: React.FC<Props> = ({
  lang,
  labels,
  value,
  disabled = false,
  align = "left",
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    function onMouseDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selectedSet = new Set(value);
  const byId = new Map(labels.map((l) => [l.id, l]));
  const selectedLabels = value
    .map((id) => byId.get(id))
    .filter((l): l is ProjectLabel => Boolean(l));

  function toggleLabel(id: string) {
    if (disabled) return;
    if (selectedSet.has(id)) {
      onChange(value.filter((x) => x !== id));
    } else {
      onChange([...value, id]);
    }
  }

  return (
    <div ref={rootRef} className="picker">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        className={`picker-trigger ${open ? "open" : ""} ${disabled ? "disabled" : ""}`}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (!disabled && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
      >
        <div className="picker-value" style={{ flexWrap: "wrap" }}>
          {selectedLabels.length > 0 ? (
            <div className="sprint-chips">
              {selectedLabels.map((lbl) => (
                <span key={lbl.id} className="label-chip" style={labelChipStyle(lbl.color)}>
                  <span>{lbl.name}</span>
                  {!disabled && (
                    <button
                      type="button"
                      className="sprint-chip-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLabel(lbl.id);
                      }}
                    >
                      ✕
                    </button>
                  )}
                </span>
              ))}
            </div>
          ) : (
            <span className="muted">
              {disabled ? t(lang, "none") : t(lang, "selectLabelsPlaceholder")}
            </span>
          )}
        </div>
        {!disabled && (
          <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
            {selectedLabels.length > 0 && (
              <button
                type="button"
                className="picker-clear"
                title={t(lang, "clearSelection")}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange([]);
                }}
              >
                ✕
              </button>
            )}
            <span className="muted" style={{ fontSize: 11 }}>▾</span>
          </div>
        )}
      </div>

      {open && !disabled && (
        <div className={`picker-menu ${align === "right" ? "align-right" : ""}`}>
          <div className="picker-list">
            {labels.length === 0 ? (
              <div className="muted" style={{ padding: "10px 8px", textAlign: "center" }}>
                {t(lang, "noLabelsYet")}
              </div>
            ) : (
              labels.map((lbl) => {
                const checked = selectedSet.has(lbl.id);
                return (
                  <button
                    key={lbl.id}
                    type="button"
                    className={`picker-option ${checked ? "selected" : ""}`}
                    onClick={() => toggleLabel(lbl.id)}
                  >
                    <span className="picker-option-main">
                      <span className={`sprint-check ${checked ? "checked" : ""}`}>
                        {checked ? "✓" : ""}
                      </span>
                      <span className="label-dot" style={{ background: lbl.color }} />
                      <span className="picker-option-title" title={lbl.name}>{lbl.name}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
