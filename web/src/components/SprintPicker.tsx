import React, { useEffect, useRef, useState } from "react";
import { t, tDynamic } from "../i18n";
import type { Lang, Sprint } from "../types";

interface Props {
  lang: Lang;
  sprints: Sprint[];
  value: string[];
  disabled?: boolean;
  align?: "left" | "right";
  onChange: (nextIds: string[]) => void;
}

export const SprintPicker: React.FC<Props> = ({
  lang,
  sprints,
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
  const sprintById = new Map(sprints.map((s) => [s.id, s]));
  const selectedSprints = value
    .map((id) => sprintById.get(id))
    .filter((s): s is Sprint => Boolean(s));

  function toggleSprint(id: string) {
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
          {selectedSprints.length > 0 ? (
            <div className="sprint-chips">
              {selectedSprints.map((sp) => (
                <span key={sp.id} className={`sprint-chip ${sp.status === "closed" ? "closed" : ""}`}>
                  <span>{sp.name}</span>
                  {!disabled && (
                    <button
                      type="button"
                      className="sprint-chip-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSprint(sp.id);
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
              {disabled ? t(lang, "backlog") : t(lang, "selectSprintsPlaceholder")}
            </span>
          )}
        </div>
        {!disabled && (
          <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
            {selectedSprints.length > 0 && (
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
            {sprints.length === 0 ? (
              <div className="muted" style={{ padding: "10px 8px", textAlign: "center" }}>
                {t(lang, "noSprints")}
              </div>
            ) : (
              sprints.map((sp) => {
                const checked = selectedSet.has(sp.id);
                return (
                  <button
                    key={sp.id}
                    type="button"
                    className={`picker-option ${checked ? "selected" : ""}`}
                    onClick={() => toggleSprint(sp.id)}
                  >
                    <span className="picker-option-main">
                      <span className={`sprint-check ${checked ? "checked" : ""}`}>
                        {checked ? "✓" : ""}
                      </span>
                      <span className="picker-option-title" title={sp.name}>{sp.name}</span>
                    </span>
                    <span
                      className={`badge ${sp.status === "active" ? "badge-progress" : sp.status === "closed" ? "badge-done" : "badge-muted"}`}
                    >
                      {tDynamic(lang, "sprint", sp.status)}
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
