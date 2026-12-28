import { createHash } from "node:crypto";
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";

const S3_ORIGIN = "https://s3.switch.test";
const BUCKET = "switch-bucket";

const escXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );

function installMockS3(store: Map<string, Uint8Array>) {
  const realFetch = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(reqUrl);
    if (url.origin !== S3_ORIGIN || !(url.pathname === `/${BUCKET}` || url.pathname.startsWith(`/${BUCKET}/`))) {
      return realFetch(input, init);
    }
    const method = (init?.method ?? "GET").toUpperCase();
    const key = decodeURIComponent(url.pathname.slice(`/${BUCKET}/`.length));

    if (method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const maxKeys = Math.max(1, Number(url.searchParams.get("max-keys") ?? 1000));
      const matched = [...store.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, maxKeys);
      const itemsXml = matched
        .map((k) => `<Contents><Key>${escXml(k)}</Key><Size>${store.get(k)!.length}</Size></Contents>`)
        .join("");
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${itemsXml}</ListBucketResult>`,
        { status: 200, headers: { "Content-Type": "application/xml" } },
      );
    }
    if (method === "POST" && url.searchParams.has("delete")) {
      const xml = new TextDecoder().decode(new Uint8Array(await new Response(init?.body).arrayBuffer()));
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
        store.delete(m[1].replace(/&amp;/g, "&"));
      }
      return new Response('<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/>', { status: 200 });
    }
    if (method === "PUT") {
      const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer());
      store.set(key, bytes);
      return new Response(null, { status: 200, headers: { ETag: `"${createHash("md5").update(bytes).digest("hex")}"` } });
    }
    if (method === "HEAD") {
      const item = store.get(key);
      if (!item) return new Response(null, { status: 404 });
      return new Response(null, { status: 200, headers: { "Content-Length": String(item.length) } });
    }
    if (method === "GET") {
      const item = store.get(key);
      if (!item) return new Response("NoSuchKey", { status: 404 });
      return new Response(item, { status: 200, headers: { "Content-Length": String(item.length) } });
    }
    if (method === "DELETE") {
      store.delete(key);
      return new Response(null, { status: 204 });
    }
    return new Response("Unsupported", { status: 405 });
  });
}

async function api(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const resp = await SELF.fetch(`https://litelane.test${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
  return { status: resp.status, json: (await resp.json().catch(() => null)) as any, resp };
}

describe("Dynamic storage backend switching & simplified full migration", () => {
  let s3Store: Map<string, Uint8Array>;
  let spy: ReturnType<typeof installMockS3>;

  beforeEach(() => {
    s3Store = new Map();
    spy = installMockS3(s3Store);
  });

  afterEach(() => {
    spy.mockRestore();
  });

  it("switches R2<->S3 dynamically, migrates full dataset with optional target clear, and guards admin APIs", async () => {
    const regAdmin = await api("/api/auth/register", {
      method: "POST",
      body: { username: "mig_admin", password: "password123" },
    });
    expect(regAdmin.status).toBe(201);
    const adminToken = regAdmin.json.token as string;

    const createMember = await api("/api/users", {
      method: "POST",
      token: adminToken,
      body: { username: "mig_user", password: "password123", role: "member" },
    });
    expect(createMember.status).toBe(201);
    const loginMember = await api("/api/auth/login", {
      method: "POST",
      body: { username: "mig_user", password: "password123" },
    });
    const memberToken = loginMember.json.token as string;

    // Non-admin is blocked from all storage admin endpoints
    expect((await api("/api/admin/storage", { token: memberToken })).status).toBe(403);
    expect((await api("/api/admin/storage/switch", { method: "POST", token: memberToken, body: { backend_id: "r2" } })).status).toBe(403);
    expect((await api("/api/admin/storage/migrate", { method: "POST", token: memberToken, body: { source_backend: "r2", target_backend: "s3:x" } })).status).toBe(403);

    // Upload two attachments onto R2
    const proj = await api("/api/projects", {
      method: "POST",
      token: adminToken,
      body: { key: "MIG", name: "Migration Project" },
    });
    const projectId = proj.json.project.id as string;
    const rawR2 = (env as unknown as Env).ATTACHMENTS!;

    const bytes1 = new Uint8Array(1024).fill(0x41);
    const form1 = new FormData();
    form1.append("file", new File([bytes1], "a.bin", { type: "application/octet-stream" }));
    const up1 = await api(`/api/projects/${projectId}/attachments`, { method: "POST", token: adminToken, body: form1 });
    expect(up1.status).toBe(201);
    const att1Id = up1.json.attachment.id as string;

    const bytes2 = new TextEncoder().encode("hello litelane migration");
    const form2 = new FormData();
    form2.append("file", new File([bytes2], "b.txt", { type: "text/plain" }));
    const up2 = await api(`/api/projects/${projectId}/attachments`, { method: "POST", token: adminToken, body: form2 });
    expect(up2.status).toBe(201);
    const att2Id = up2.json.attachment.id as string;

    const r2Key1 = `litelane/${projectId}/${att1Id}`;
    const r2Key2 = `litelane/${projectId}/${att2Id}`;
    expect(await rawR2.head(r2Key1)).not.toBeNull();
    expect(await rawR2.head(r2Key2)).not.toBeNull();

    // Save S3 profile (with connectivity test)
    const save = await api("/api/admin/storage/profiles", {
      method: "POST",
      token: adminToken,
      body: {
        name: "Backup S3",
        endpoint: S3_ORIGIN,
        bucket: BUCKET,
        region: "auto",
        access_key_id: "ak",
        secret_access_key: "sk",
        force_path_style: true,
        test: true,
      },
    });
    expect(save.status).toBe(200);
    const s3Id = save.json.profile.id as string;
    expect(s3Id.startsWith("s3:")).toBe(true);

    const info = await api("/api/admin/storage", { token: adminToken });
    expect(info.json.profiles[0].secret_access_key).toBeUndefined();
    expect(info.json.profiles[0].has_secret).toBe(true);

    // Pre-populate stale object under `litelane/` AND an unrelated object outside `litelane/`
    s3Store.set("litelane/stale/old-file", new Uint8Array([1, 2, 3]));
    s3Store.set("other-app/keep-me", new Uint8Array([9, 9, 9]));

    // Full migration WITHOUT clear_target keeps stale object
    const migKeep = await api("/api/admin/storage/migrate", {
      method: "POST",
      token: adminToken,
      body: { source_backend: "r2", target_backend: s3Id, clear_target: false },
    });
    expect(migKeep.status).toBe(200);
    expect(migKeep.json.cleared).toBe(0);
    expect(migKeep.json.copied).toBe(2);
    expect(migKeep.json.total).toBe(2);
    expect(migKeep.json.missing).toBe(0);
    expect(migKeep.json.done).toBe(true);
    expect(s3Store.has("litelane/stale/old-file")).toBe(true);
    expect(s3Store.has(r2Key1)).toBe(true);
    expect(s3Store.has(r2Key2)).toBe(true);
    expect(s3Store.has("other-app/keep-me")).toBe(true);

    // Full migration WITH clear_target deletes `litelane/` stale objects first, leaves `other-app/keep-me` untouched, copies all from R2
    const migClear = await api("/api/admin/storage/migrate", {
      method: "POST",
      token: adminToken,
      body: { source_backend: "r2", target_backend: s3Id, clear_target: true },
    });
    expect(migClear.status).toBe(200);
    expect(migClear.json.cleared).toBe(3); // old-file + r2Key1 + r2Key2
    expect(migClear.json.copied).toBe(2);
    expect(migClear.json.done).toBe(true);
    expect(s3Store.has("litelane/stale/old-file")).toBe(false);
    expect(s3Store.has(r2Key1)).toBe(true);
    expect(s3Store.has(r2Key2)).toBe(true);
    expect(s3Store.has("other-app/keep-me")).toBe(true);
    // Source R2 remains untouched
    expect(await rawR2.head(r2Key1)).not.toBeNull();

    // Switch active backend to S3 — cannot delete active profile
    const sw = await api("/api/admin/storage/switch", {
      method: "POST",
      token: adminToken,
      body: { backend_id: s3Id },
    });
    expect(sw.status).toBe(200);
    expect(sw.json.storage_backend).toBe("s3");
    expect((await api(`/api/admin/storage/profiles/${encodeURIComponent(s3Id)}`, { method: "DELETE", token: adminToken })).status).toBe(409);

    const statusAfter = await api("/api/status");
    expect(statusAfter.json.storage_backend).toBe("s3");

    // Migrated files are served cleanly from S3
    const dl1 = await SELF.fetch(`https://litelane.test/api/attachments/${att1Id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(dl1.status).toBe(200);
    expect(new Uint8Array(await dl1.arrayBuffer())).toEqual(bytes1);

    // Paginated migration S3 -> R2 with clear_target
    const pClear = await api("/api/admin/storage/migrate", {
      method: "POST",
      token: adminToken,
      body: { source_backend: s3Id, target_backend: "r2", clear_target: true, phase: "clear", batch_size: 1 },
    });
    expect(pClear.status).toBe(200);
    expect(pClear.json.cleared).toBe(2);
    expect(pClear.json.phase).toBe("copy");

    const pCopy1 = await api("/api/admin/storage/migrate", {
      method: "POST",
      token: adminToken,
      body: { source_backend: s3Id, target_backend: "r2", clear_target: true, phase: "copy", cursor: null, batch_size: 1 },
    });
    expect(pCopy1.status).toBe(200);
    expect(pCopy1.json.copied).toBe(1);
    expect(pCopy1.json.done).toBe(false);
    expect(pCopy1.json.next_cursor).toBeTruthy();

    const pCopy2 = await api("/api/admin/storage/migrate", {
      method: "POST",
      token: adminToken,
      body: { source_backend: s3Id, target_backend: "r2", clear_target: true, phase: "copy", cursor: pCopy1.json.next_cursor, batch_size: 1 },
    });
    expect(pCopy2.status).toBe(200);
    expect(pCopy2.json.copied).toBe(1);
    expect(pCopy2.json.done).toBe(true);

    // Switch back to R2 and delete S3 profile
    expect((await api("/api/admin/storage/switch", { method: "POST", token: adminToken, body: { backend_id: "r2" } })).status).toBe(200);
    expect((await api(`/api/admin/storage/profiles/${encodeURIComponent(s3Id)}`, { method: "DELETE", token: adminToken })).status).toBe(200);
    expect(await rawR2.head(r2Key1)).not.toBeNull();
    expect(await rawR2.head(r2Key2)).not.toBeNull();
  });
});
