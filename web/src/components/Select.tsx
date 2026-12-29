import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Lang } from "../types";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** Optional small colored status/priority dot */
  dot?: string;
  /** Optional trailing short tag (e.g. sprint status) */
  meta?: string;
  /** Optional group header label */
  group?: string;
}

export interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** "inline" for filter bars & toolbars; "block" (default) for forms */
  variant?: "block" | "inline";
  /** Show compact active pill styling + clear button when value differs from defaultValue */
  filterLabel?: string;
  /** Value considered "unfiltered" for active styling (defaults to "") */
  defaultValue?: string;
  /** Allow one-click clear button when active */
  clearable?: boolean;
  /** Override search box visibility (defaults to true when options.length >= 8) */
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Optional explicit locale; falls back to documentElement.lang */
  lang?: Lang;
  /** Optional leading icon for trigger */
  icon?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  id?: string;
  name?: string;
  required?: boolean;
  "aria-label"?: string;
  title?: string;
  /** Menu horizontal alignment relative to trigger */
  align?: "left" | "right";
  /** Size tweak for dense tables (e.g. Kanban card / matrix cells) */
  size?: "sm" | "md";
}

export const Select: React.FC<SelectProps> = ({
  value,
  options,
  onChange,
  placeholder = "",
  variant = "block",
  filterLabel,
  defaultValue = "",
  clearable = false,
  searchable,
  searchPlaceholder,
  emptyText,
  lang,
  icon,
  disabled = false,
  className = "",
  style,
  id,
  name,
  required = false,
  "aria-label": ariaLabel,
  title,
  align = "left",
  size = "md",
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(-1);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left?: number; right?: number; minWidth: number; maxHeight: number } | null>(null);

  // Resolve UI language from explicit prop or synced <html lang="...">
  const isEn = lang ? lang === "en" : typeof document !== "undefined" && document.documentElement.lang.startsWith("en");
  const resolvedEmptyText = emptyText ?? (isEn ? "No matching options" : "无匹配选项");
  const resolvedSearchPlaceholder = searchPlaceholder ?? (isEn ? "Search..." : "搜索...");
  const resolvedSearchAria = searchPlaceholder ?? (isEn ? "Search options" : "搜索选项");
  const resolvedClearLabel = isEn ? "Clear filter" : "清除筛选";

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const selected = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );

  const isFiltered = variant === "inline" && Boolean(filterLabel || clearable) && value !== defaultValue;
  const showSearch = searchable ?? options.length >= 8;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.meta && o.meta.toLowerCase().includes(q)),
    );
  }, [options, query]);

  // Close when disabled
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // Position portal popover safely inside viewport
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const updatePosition = () => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const gap = 5;
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const preferUp = spaceBelow < 220 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(140, Math.min(320, preferUp ? spaceAbove - gap : spaceBelow - gap));
      const minWidth = variant === "inline" ? Math.max(rect.width, 180) : rect.width;

      // Clamp horizontally so menu never overflows viewport right/left edge
      const vw = window.innerWidth;
      if (align === "right" || rect.left + minWidth > vw - 12) {
        const right = Math.max(12, vw - rect.right);
        setPos({
          top: preferUp ? undefined : rect.bottom + gap,
          bottom: preferUp ? window.innerHeight - rect.top + gap : undefined,
          right,
          minWidth,
          maxHeight,
        });
      } else {
        const left = Math.max(12, rect.left);
        setPos({
          top: preferUp ? undefined : rect.bottom + gap,
          bottom: preferUp ? window.innerHeight - rect.top + gap : undefined,
          left,
          minWidth,
          maxHeight,
        });
      }
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, variant, align]);

  // Reset search & highlight selected item when opening
  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIdx(-1);
      return;
    }
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIdx(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));
    if (showSearch) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, showSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;
    function onMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  function moveActive(step: 1 | -1) {
    if (filtered.length === 0) return;
    let idx = activeIdx;
    for (let i = 0; i < filtered.length; i++) {
      idx = (idx + step + filtered.length) % filtered.length;
      if (!filtered[idx].disabled) {
        setActiveIdx(idx);
        const optEl = menuRef.current?.querySelector<HTMLElement>(`[data-opt-idx="${idx}"]`);
        optEl?.scrollIntoView({ block: "nearest" });
        return;
      }
    }
  }

  function handleSelect(opt: SelectOption) {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveActive(-1);
    } else if (e.key === "Enter" || (e.key === " " && e.target !== searchRef.current)) {
      if (!open) {
        e.preventDefault();
        setOpen(true);
      } else if (activeIdx >= 0 && filtered[activeIdx]) {
        e.preventDefault();
        handleSelect(filtered[activeIdx]);
      }
    }
  }

  const displayText = selected
    ? isFiltered && filterLabel
      ? `${filterLabel}: ${selected.label}`
      : selected.label
    : placeholder;

  const isPlaceholder = !selected && Boolean(placeholder);

  // Track group headers for rendering
  let lastGroup: string | undefined;

  const menuNode = open && pos
    ? createPortal(
        <div
          ref={menuRef}
          className="ui-select-menu"
          style={{
            position: "fixed",
            top: pos.top,
            bottom: pos.bottom,
            left: pos.left,
            right: pos.right,
            minWidth: pos.minWidth,
            maxWidth: "min(360px, calc(100vw - 24px))",
          }}
        >
          {showSearch && (
            <div className="ui-select-search-wrap">
              <svg className="ui-select-search-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                ref={searchRef}
                type="text"
                className="ui-select-search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={resolvedSearchPlaceholder}
                aria-label={resolvedSearchAria}
              />
            </div>
          )}
          <div
            id={listboxId}
            role="listbox"
            className="ui-select-list"
            style={{ maxHeight: pos.maxHeight }}
          >
            {filtered.length === 0 ? (
              <div className="ui-select-empty">{resolvedEmptyText}</div>
            ) : (
              filtered.map((opt, idx) => {
                const showGroup = opt.group && opt.group !== lastGroup;
                lastGroup = opt.group;
                const isSelected = opt.value === value;
                const isActive = idx === activeIdx;
                return (
                  <React.Fragment key={`${opt.value}-${idx}`}>
                    {showGroup && <div className="ui-select-group">{opt.group}</div>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      data-opt-idx={idx}
                      className={`ui-select-option${isSelected ? " selected" : ""}${isActive ? " active" : ""}`}
                      onMouseEnter={() => !opt.disabled && setActiveIdx(idx)}
                      onClick={() => handleSelect(opt)}
                    >
                      <span className="ui-select-option-main">
                        {opt.dot && (
                          <span className="ui-select-dot" style={{ background: opt.dot }} aria-hidden="true" />
                        )}
                        <span className="ui-select-option-label">{opt.label}</span>
                      </span>
                      <span className="ui-select-option-tail">
                        {opt.meta && <span className="ui-select-option-meta">{opt.meta}</span>}
                        {isSelected && (
                          <svg className="ui-select-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m5 12 4.5 4.5L19 7" />
                          </svg>
                        )}
                      </span>
                    </button>
                  </React.Fragment>
                );
              })
            )}
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <div
      ref={rootRef}
      className={`ui-select ui-select-${variant} ui-select-${size}${isFiltered ? " is-filtered" : ""}${open ? " is-open" : ""}${disabled ? " is-disabled" : ""}${className ? ` ${className}` : ""}`}
      style={style}
    >
      {name && (
        <input type="hidden" name={name} value={value} required={required} readOnly />
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        className="ui-select-trigger"
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
      >
        <span className="ui-select-value">
          {selected?.dot ? (
            <span className="ui-select-dot" style={{ background: selected.dot }} aria-hidden="true" />
          ) : (
            icon && <span className="ui-select-icon" aria-hidden="true">{icon}</span>
          )}
          <span className={`ui-select-text${isPlaceholder ? " is-placeholder" : ""}`}>
            {displayText}
          </span>
        </span>
        <span className="ui-select-tail">
          <svg className="ui-select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {isFiltered && clearable && !disabled && (
        <button
          type="button"
          className="ui-select-clear"
          aria-label={resolvedClearLabel}
          title={resolvedClearLabel}
          onClick={(e) => {
            e.stopPropagation();
            onChange(defaultValue);
            setOpen(false);
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      )}
      {menuNode}
    </div>
  );
};
