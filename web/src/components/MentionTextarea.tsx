import React, { useMemo, useRef, useState } from "react";
import type { ProjectMember } from "../types";

interface Props {
  value: string;
  onChange: (next: string) => void;
  members: ProjectMember[];
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  rows?: number;
  style?: React.CSSProperties;
  className?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

interface ActiveMention {
  start: number;
  end: number;
  query: string;
}

function findActiveMention(text: string, caret: number): ActiveMention | null {
  const before = text.slice(0, caret);
  const m = /(?:^|[\s(（【\[])@([a-zA-Z0-9._-]*)$/.exec(before);
  if (!m) return null;
  const query = m[1];
  const start = caret - query.length - 1;
  return { start, end: caret, query };
}

export const MentionTextarea: React.FC<Props> = ({
  value,
  onChange,
  members,
  onPaste,
  placeholder,
  rows,
  style,
  className = "textarea",
  autoFocus,
  disabled,
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<ActiveMention | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const candidates = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return members
      .filter((m) => !m.disabled_at)
      .filter((m) => {
        if (!q) return true;
        return m.username.toLowerCase().includes(q) || m.display_name.toLowerCase().includes(q);
      })
      .slice(0, 8);
  }, [mention, members]);

  function syncMention(nextVal: string, caret: number | null) {
    if (caret === null || members.length === 0) {
      setMention(null);
      return;
    }
    const found = findActiveMention(nextVal, caret);
    setMention(found);
    setHighlightIdx(0);
  }

  function insertMember(m: ProjectMember) {
    if (!mention) return;
    const inserted = `@${m.username} `;
    const nextVal = value.slice(0, mention.start) + inserted + value.slice(mention.end);
    const nextCaret = mention.start + inserted.length;
    onChange(nextVal);
    setMention(null);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!mention || candidates.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((i) => (i + 1) % candidates.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((i) => (i - 1 + candidates.length) % candidates.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      insertMember(candidates[Math.min(highlightIdx, candidates.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMention(null);
    }
  }

  return (
    <div className="mention-wrap">
      <textarea
        ref={ref}
        className={className}
        rows={rows}
        style={style}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        onPaste={onPaste}
        onChange={(e) => {
          onChange(e.target.value);
          syncMention(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) => syncMention(value, e.currentTarget.selectionStart)}
        onKeyUp={(e) => {
          if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
            syncMention(value, e.currentTarget.selectionStart);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          // Delay close slightly so option mouseDown can run first
          setTimeout(() => setMention(null), 120);
        }}
      />
      {mention && candidates.length > 0 && (
        <div className="mention-menu">
          {candidates.map((m, idx) => (
            <button
              key={m.user_id}
              type="button"
              className={`mention-option ${idx === highlightIdx ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMember(m);
              }}
              onMouseEnter={() => setHighlightIdx(idx)}
            >
              <strong>{m.display_name || m.username}</strong>
              <span className="muted">@{m.username}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
