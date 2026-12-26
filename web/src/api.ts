import type { Attachment } from "./types";

export class ApiClientError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const resp = await fetch(path, {
    method: opts.method ?? "GET",
    headers,
    body,
    credentials: "same-origin",
  });
  const text = await resp.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!resp.ok) {
    throw new ApiClientError(
      resp.status,
      data?.error?.code ?? "error",
      data?.error?.message ?? `HTTP ${resp.status}`,
    );
  }
  return data as T;
}

export async function uploadAttachmentFile(
  projectId: string,
  file: File,
  itemId?: string | null,
): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file, file.name || `paste-${Date.now()}.png`);
  if (itemId) form.append("item_id", itemId);
  const resp = await fetch(`/api/projects/${projectId}/attachments`, {
    method: "POST",
    body: form,
    credentials: "same-origin",
  });
  const data = (await resp.json().catch(() => null)) as any;
  if (!resp.ok) {
    throw new ApiClientError(
      resp.status,
      data?.error?.code ?? "error",
      data?.error?.message ?? `HTTP ${resp.status}`,
    );
  }
  return data.attachment as Attachment;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTime(ms: number, lang: "zh" | "en"): string {
  try {
    return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  }
}
