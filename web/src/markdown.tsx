// Safe, zero-dependency Markdown renderer (no dangerouslySetInnerHTML).
// Supports headings, bullet/numbered lists, fenced code blocks, inline code,
// bold, italic, links, and inline images (including authenticated /api/attachments/...).

import React from "react";

interface MarkdownProps {
  text: string;
  onImageClick?: (src: string, alt: string) => void;
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith("/api/attachments/")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function renderTextWithMentions(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(^|[^a-zA-Z0-9._-])(@[a-zA-Z0-9][a-zA-Z0-9._-]{1,31})(?=$|[^a-zA-Z0-9._-])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(text)) !== null) {
    const start = m.index + m[1].length;
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <span key={`${keyPrefix}-m-${idx++}`} className="md-mention">
        {m[2]}
      </span>,
    );
    last = start + m[2].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function renderInline(line: string, onImageClick?: (src: string, alt: string) => void): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;

  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > last) nodes.push(...renderTextWithMentions(line.slice(last, m.index), `t-${key++}`));
    if (m[2] !== undefined && m[3] !== undefined) {
      const alt = m[2];
      const src = m[3].trim();
      if (isSafeUrl(src)) {
        nodes.push(
          <img
            key={`img-${key++}`}
            src={src}
            alt={alt || "image"}
            className="md-img"
            loading="lazy"
            onClick={() => onImageClick?.(src, alt)}
          />,
        );
      } else {
        nodes.push(m[0]);
      }
    } else if (m[4] !== undefined && m[5] !== undefined) {
      const label = m[4];
      const href = m[5].trim();
      if (isSafeUrl(href)) {
        nodes.push(
          <a key={`a-${key++}`} href={href} target="_blank" rel="noopener noreferrer" className="md-link">
            {label}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (m[6] !== undefined) {
      nodes.push(<code key={`c-${key++}`} className="md-inline-code">{m[6]}</code>);
    } else if (m[7] !== undefined) {
      nodes.push(<strong key={`b-${key++}`}>{m[7]}</strong>);
    } else if (m[8] !== undefined) {
      nodes.push(<em key={`i-${key++}`}>{m[8]}</em>);
    }
    last = m.index + m[0].length;
  }
  if (last < line.length) nodes.push(...renderTextWithMentions(line.slice(last), `t-${key++}`));
  return nodes;
}

export const MarkdownView: React.FC<MarkdownProps> = ({ text, onImageClick }) => {
  if (!text.trim()) return null;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push(
        <pre key={`pre-${k++}`} className="md-pre">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Heading
    const h = line.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      const level = h[1].length;
      const content = renderInline(h[2], onImageClick);
      const Tag = `h${Math.min(level + 2, 6)}` as keyof React.JSX.IntrinsicElements;
      blocks.push(<Tag key={`h-${k++}`} className="md-heading">{content}</Tag>);
      i++;
      continue;
    }

    // Bullet list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(<li key={`li-${i}`}>{renderInline(lines[i].replace(/^\s*[-*]\s+/, ""), onImageClick)}</li>);
        i++;
      }
      blocks.push(<ul key={`ul-${k++}`} className="md-list">{items}</ul>);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(<li key={`oli-${i}`}>{renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""), onImageClick)}</li>);
        i++;
      }
      blocks.push(<ol key={`ol-${k++}`} className="md-list">{items}</ol>);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${k++}`} className="md-p">
        {para.map((pl, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl, onImageClick)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return <div className="md-body">{blocks}</div>;
};
