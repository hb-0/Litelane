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

const SWR_CACHE_MAX = 60;
const SWR_CACHE_TTL_MS = 5 * 60_000;
const swrCache = new Map<string, { data: unknown; ts: number }>();
const inflightGets = new Map<string, Promise<unknown>>();

export function getCachedApi<T>(path: string): T | null {
  const entry = swrCache.get(path);
  if (!entry) return null;
  if (Date.now() - entry.ts > SWR_CACHE_TTL_MS) {
    swrCache.delete(path);
    return null;
  }
  return entry.data as T;
}

export function setCachedApi<T>(path: string, data: T): void {
  if (swrCache.has(path)) swrCache.delete(path);
  else if (swrCache.size >= SWR_CACHE_MAX) {
    const oldest = swrCache.keys().next().value;
    if (oldest !== undefined) swrCache.delete(oldest);
  }
  swrCache.set(path, { data, ts: Date.now() });
}

export function invalidateApiCache(prefix?: string): void {
  if (!prefix) {
    swrCache.clear();
    return;
  }
  for (const k of swrCache.keys()) {
    if (k.startsWith(prefix)) swrCache.delete(k);
  }
}

export async function apiFetch<T>(
  path: string,
  opts: { method?: string; body?: unknown; signal?: AbortSignal; cache?: boolean } = {},
): Promise<T> {
  const method = (opts.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  // Deduplicate identical concurrent GET requests when no custom AbortSignal is passed.
  if (method === "GET" && !opts.signal) {
    const existing = inflightGets.get(path);
    if (existing) return existing as Promise<T>;
  }

  const run = (async (): Promise<T> => {
    const resp = await fetch(path, {
      method,
      headers,
      body,
      credentials: "same-origin",
      signal: opts.signal,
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
    if (method === "GET" && opts.cache) {
      setCachedApi(path, data);
    } else if (method !== "GET") {
      // Any mutation clears stale cached GET views so subsequent switches revalidate fresh data.
      invalidateApiCache();
    }
    return data as T;
  })();

  if (method === "GET" && !opts.signal) {
    inflightGets.set(path, run);
    try {
      return await run;
    } finally {
      if (inflightGets.get(path) === run) inflightGets.delete(path);
    }
  }
  return run;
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
