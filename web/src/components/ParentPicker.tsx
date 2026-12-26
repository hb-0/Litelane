import React, { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { t, tDynamic } from "../i18n";
import type { Lang, ParentRef, WorkItem } from "../types";

interface Props {
  lang: Lang;
  projectId: string;
  allowedKinds: ("story" | "task")[];
  value: ParentRef | null;
  excludeId?: string;
  disabled?: boolean;
  align?: "left" | "right";
  onChange: (next: ParentRef | null) => void;
}

function statusBadgeClass(status?: string): string {
  if (status === "in_progress") return "badge-progress";
  if (status === "in_review" || status === "resolved") return "badge-review";
  if (status === "done" || status === "closed") return "badge-done";
  return "badge-open";
}

export const ParentPicker: React.FC<Props> = ({
  lang,
  projectId,
  allowedKinds,
  value,
  excludeId,
  disabled = false,
  align = "left",
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "story" | "task">("all");
  const [options, setOptions] = useState<WorkItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);

  const allowedKey = allowedKinds.join(",");

  useEffect(() => {
    setKindFilter("all");
  }, [allowedKey]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // Close when clicking outside or pressing Escape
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

  // Fetch matching candidates when menu is open
  useEffect(() => {
    if (!open || disabled) return;
    const seq = ++reqSeqRef.current;
    const delay = query.trim() ? 220 : 0;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        const kindParam = kindFilter === "all" ? allowedKey : kindFilter;
        params.set("kind", kindParam);
        params.set("sort", "picker");
        params.set("limit", "20");
        if (query.trim()) params.set("q", query.trim());
        const res = await apiFetch<{ items: WorkItem[] }>(
          `/api/projects/${projectId}/items?${params.toString()}`,
        );
        if (reqSeqRef.current !== seq) return;
        setOptions(excludeId ? res.items.filter((it) => it.id !== excludeId) : res.items);
      } catch (err: any) {
        if (reqSeqRef.current !== seq) return;
        setError(err?.message ?? "Search failed");
      } finally {
        if (reqSeqRef.current === seq) setLoading(false);
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [open, disabled, projectId, allowedKey, kindFilter, query, excludeId]);

  function toggleOpen() {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setQuery("");
        window.setTimeout(() => inputRef.current?.focus(), 0);
      }
      return next;
    });
  }

  function handleSelect(it: WorkItem) {
    onChange({
      id: it.id,
      project_key: it.project_key,
      seq: it.seq,
      kind: it.kind,
      title: it.title,
      status: it.status,
    });
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="picker">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        className={`picker-trigger ${open ? "open" : ""} ${disabled ? "disabled" : ""}`}
        onClick={toggleOpen}
        onKeyDown={(e) => {
          if (!disabled && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            toggleOpen();
          }
        }}
      >
        <div className="picker-value">
          {value ? (
            <>
              <span className={`badge badge-${value.kind}`}>{tDynamic(lang, "kind", value.kind)}</span>
              <span className="item-code">{value.project_key}-{value.seq}</span>
              <span className="picker-value-title" title={value.title}>{value.title}</span>
            </>
          ) : (
            <span className="muted">
              {disabled ? t(lang, "none") : t(lang, "selectParentPlaceholder")}
            </span>
          )}
        </div>
        {!disabled && (
          <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
            {value && (
              <button
                type="button"
                className="picker-clear"
                title={t(lang, "clearSelection")}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(null);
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
          <input
            ref={inputRef}
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(lang, "searchParentPlaceholder")}
          />

          {allowedKinds.length > 1 && (
            <div className="pill-tabs" style={{ alignSelf: "flex-start" }}>
              {(["all", "story", "task"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`pill-tab ${kindFilter === k ? "active" : ""}`}
                  onClick={() => setKindFilter(k)}
                >
                  {k === "all" ? t(lang, "all") : k === "story" ? t(lang, "stories") : t(lang, "tasks")}
                </button>
              ))}
            </div>
          )}

          {error && <div className="error-banner" style={{ marginBottom: 0 }}>{error}</div>}

          <div className="picker-list">
            {loading && options.length === 0 ? (
              <div className="muted" style={{ padding: "10px 8px", textAlign: "center" }}>
                {t(lang, "searching")}
              </div>
            ) : options.length === 0 ? (
              <div className="muted" style={{ padding: "10px 8px", textAlign: "center" }}>
                {t(lang, "noItems")}
              </div>
            ) : (
              options.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className={`picker-option ${value?.id === it.id ? "selected" : ""}`}
                  onClick={() => handleSelect(it)}
                >
                  <span className="picker-option-main">
                    <span className={`badge badge-${it.kind}`}>{tDynamic(lang, "kind", it.kind)}</span>
                    <span className="item-code">{it.project_key}-{it.seq}</span>
                    <span className="picker-option-title" title={it.title}>{it.title}</span>
                  </span>
                  <span className={`badge ${statusBadgeClass(it.status)}`}>
                    {tDynamic(lang, "status", it.status)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
