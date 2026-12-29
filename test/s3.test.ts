import { createHash } from "node:crypto";
import { SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { s3Bucket } from "../src/s3";

interface StoredObj {
  bytes: Uint8Array;
  etag: string;
  contentType: string;
}

const S3_ORIGIN = "https://s3.example.test";
const BUCKET = "litelane-test";

const escXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );

function installMockS3(
  store: Map<string, StoredObj>,
  log: { method: string; url: string; auth: string; sha: string; md5: string | null; contentType: string | null }[],
) {
  const realFetch = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(reqUrl);
    const isPath = url.origin === S3_ORIGIN && (url.pathname === `/${BUCKET}` || url.pathname.startsWith(`/${BUCKET}/`));
    const isVhost = url.origin === `https://${BUCKET}.s3.example.test`;
    if (!isPath && !isVhost) return realFetch(input, init);

    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const auth = headers.get("Authorization") ?? "";
    const sha = headers.get("x-amz-content-sha256") ?? "";
    const md5 = headers.get("Content-MD5");
    const contentType = headers.get("Content-Type");
    log.push({ method, url: reqUrl, auth, sha, md5, contentType });

    if (!auth.startsWith("AWS4-HMAC-SHA256 Credential=test-ak/") || !auth.includes("/us-west-004/s3/aws4_request")) {
      return new Response("InvalidSignature", { status: 403 });
    }
    if (!/^[0-9a-f]{64}$/.test(sha)) {
      return new Response("InvalidContentSHA256", { status: 400 });
    }

    const key = isPath
      ? decodeURIComponent(url.pathname.slice(`/${BUCKET}/`.length))
      : decodeURIComponent(url.pathname.slice(1));

    // ListObjectsV2
    if (method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const maxKeys = Math.max(1, Number(url.searchParams.get("max-keys") ?? 1000));
      const token = url.searchParams.get("continuation-token") ?? "";
      const matched = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const startIdx = token ? Math.max(0, Number(token)) : 0;
      const page = matched.slice(startIdx, startIdx + maxKeys);
      const isTruncated = startIdx + page.length < matched.length;
      const itemsXml = page
        .map((k) => {
          const item = store.get(k)!;
          return `<Contents><Key>${escXml(k)}</Key><Size>${item.bytes.length}</Size><ETag>${escXml(item.etag)}</ETag><LastModified>${new Date().toISOString()}</LastModified></Contents>`;
        })
        .join("");
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
        `<IsTruncated>${isTruncated ? "true" : "false"}</IsTruncated>` +
        (isTruncated ? `<NextContinuationToken>${startIdx + page.length}</NextContinuationToken>` : "") +
        itemsXml +
        `</ListBucketResult>`;
      return new Response(xml, { status: 200, headers: { "Content-Type": "application/xml" } });
    }

    // Batch delete: POST ?delete=
    if (method === "POST" && url.searchParams.has("delete")) {
      const raw = new Uint8Array(await new Response(init?.body).arrayBuffer());
      const expectedMd5 = createHash("md5").update(raw).digest("base64");
      if (md5 !== expectedMd5) return new Response("BadDigest", { status: 400 });
      const xml = new TextDecoder().decode(raw);
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
        const k = m[1]
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/&amp;/g, "&");
        store.delete(k);
      }
      return new Response('<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/>', { status: 200 });
    }

    if (method === "PUT") {
      const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer());
      const expectedSha = createHash("sha256").update(bytes).digest("hex");
      if (sha !== expectedSha) return new Response("SHA256Mismatch", { status: 400 });
      const etag = `"${createHash("md5").update(bytes).digest("hex")}"`;
      store.set(key, { bytes, etag, contentType: contentType ?? "application/octet-stream" });
      return new Response(null, { status: 200, headers: { ETag: etag } });
    }

    if (method === "HEAD") {
      const item = store.get(key);
      if (!item) return new Response(null, { status: 404 });
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Length": String(item.bytes.length),
          ETag: item.etag,
          "Last-Modified": new Date().toUTCString(),
        },
      });
    }

    if (method === "GET") {
      const item = store.get(key);
      if (!item) return new Response("NoSuchKey", { status: 404 });
      const range = headers.get("Range");
      if (range) {
        const m = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (!m) return new Response("InvalidRange", { status: 416 });
        const start = Number(m[1]);
        const end = m[2] ? Math.min(item.bytes.length - 1, Number(m[2])) : item.bytes.length - 1;
        const slice = item.bytes.subarray(start, end + 1);
        return new Response(slice, {
          status: 206,
          headers: {
            "Content-Length": String(slice.length),
            "Content-Range": `bytes ${start}-${end}/${item.bytes.length}`,
            ETag: item.etag,
          },
        });
      }
      return new Response(item.bytes, {
        status: 200,
        headers: {
          "Content-Length": String(item.bytes.length),
          ETag: item.etag,
        },
      });
    }

    if (method === "DELETE") {
      store.delete(key);
      return new Response(null, { status: 204 });
    }

    return new Response("MethodNotAllowed", { status: 405 });
  });
}

describe("Litelane S3-compatible object storage mode (no R2)", () => {
  const store = new Map<string, StoredObj>();
  const log: { method: string; url: string; auth: string; sha: string; md5: string | null; contentType: string | null }[] = [];
  let spy: ReturnType<typeof installMockS3>;

  beforeEach(() => {
    store.clear();
    log.length = 0;
    spy = installMockS3(store, log);
  });

  afterEach(() => {
    spy.mockRestore();
  });

  it("reports storage_backend=s3 and supports attachment upload, download, and batch delete on project removal", async () => {
    const st = await SELF.fetch("https://litelane.test/api/status");
    expect(st.status).toBe(200);
    const stJson = (await st.json()) as any;
    expect(stJson.storage_backend).toBe("s3");
    expect(stJson.max_attachment_bytes).toBe(26_214_400);

    const reg = await SELF.fetch("https://litelane.test/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "s3admin", password: "password123" }),
    });
    expect(reg.status).toBe(201);
    const { token } = (await reg.json()) as any;

    const projRes = await SELF.fetch("https://litelane.test/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ key: "S3P", name: "S3 Project" }),
    });
    expect(projRes.status).toBe(201);
    const projectId = ((await projRes.json()) as any).project.id as string;

    const payload1 = new Uint8Array(64_000);
    for (let i = 0; i < payload1.length; i++) payload1[i] = (i * 17 + 5) & 0xff;
    const form1 = new FormData();
    form1.append("file", new File([payload1], "shot.png", { type: "image/png" }));
    const up1 = await SELF.fetch(`https://litelane.test/api/projects/${projectId}/attachments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form1,
    });
    expect(up1.status).toBe(201);
    const att1 = ((await up1.json()) as any).attachment;

    const payload2 = new TextEncoder().encode("second attachment content");
    const form2 = new FormData();
    form2.append("file", new File([payload2], "note.txt", { type: "text/plain" }));
    const up2 = await SELF.fetch(`https://litelane.test/api/projects/${projectId}/attachments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form2,
    });
    expect(up2.status).toBe(201);

    expect(store.size).toBe(2);
    expect(log.some((r) => r.method === "PUT" && r.contentType === "image/png")).toBe(true);

    // Download verifies byte-for-byte integrity
    const dl = await SELF.fetch(`https://litelane.test/api/attachments/${att1.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(payload1);

    // Storage info reports s3 backend & usage
    const stats = await SELF.fetch("https://litelane.test/api/admin/storage", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const statsJson = (await stats.json()) as any;
    expect(statsJson.backend).toBe("s3");
    expect(statsJson.file_count).toBe(2);
    expect(statsJson.used_bytes).toBe(payload1.length + payload2.length);
    expect(statsJson.profiles[0].from_env).toBe(true);
    expect(statsJson.profiles[0].secret_access_key).toBeUndefined();

    // Moving project to trash keeps S3 objects intact; permanent delete triggers batched POST ?delete=
    const delProj = await SELF.fetch(`https://litelane.test/api/projects/${projectId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delProj.status).toBe(200);
    expect(store.size).toBe(2);

    const permDelProj = await SELF.fetch(`https://litelane.test/api/projects/${projectId}/permanent`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(permDelProj.status).toBe(200);
    expect(store.size).toBe(0);
    expect(log.some((r) => r.method === "POST" && r.url.includes("?delete=") && Boolean(r.md5))).toBe(true);
  });

  it("handles list pagination, 404, head, range, empty range, and virtual-hosted-style URLs", async () => {
    const bucket = s3Bucket({
      S3_ENDPOINT: S3_ORIGIN,
      S3_BUCKET: BUCKET,
      S3_REGION: "us-west-004",
      S3_ACCESS_KEY_ID: "test-ak",
      S3_SECRET_ACCESS_KEY: "test-sk",
      S3_FORCE_PATH_STYLE: "false",
    } as unknown as Env);

    expect(await bucket.get("missing/key")).toBeNull();
    expect(await bucket.head("missing/key")).toBeNull();

    await bucket.put("p/1/a b&c", new TextEncoder().encode("hello s3"));
    await bucket.put("p/1/d", new TextEncoder().encode("world"));
    await bucket.put("other/x", new TextEncoder().encode("keep"));
    expect(log.some((r) => r.url.startsWith(`https://${BUCKET}.s3.example.test/p/1/a%20b%26c`))).toBe(true);

    const head = await bucket.head("p/1/a b&c");
    expect(head?.size).toBe(8);

    const zero = await bucket.get("p/1/a b&c", { range: { offset: 0, length: 0 } });
    expect((await zero!.arrayBuffer()).byteLength).toBe(0);

    const sliced = await bucket.get("p/1/a b&c", { range: { offset: 6, length: 2 } });
    expect(sliced?.size).toBe(8);
    expect(await sliced!.text()).toBe("s3");

    const page1 = await bucket.list({ prefix: "p/", limit: 1 });
    expect(page1.objects.map((o) => o.key)).toEqual(["p/1/a b&c"]);
    expect(page1.truncated).toBe(true);
    const cursor = page1.truncated ? page1.cursor : undefined;
    expect(cursor).toBeTruthy();

    const page2 = await bucket.list({ prefix: "p/", limit: 1, cursor });
    expect(page2.objects.map((o) => o.key)).toEqual(["p/1/d"]);
    expect(page2.truncated).toBe(false);

    await bucket.delete("p/1/a b&c");
    expect(await bucket.head("p/1/a b&c")).toBeNull();
  });

  it("matches the official AWS SigV4 GET Object with Range test vector byte-for-byte", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2013-05-24T00:00:00.000Z"));
    let capturedAuth = "";
    let capturedUrl = "";
    spy.mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      capturedAuth = new Headers(init?.headers).get("Authorization") ?? "";
      return new Response("0123456789", {
        status: 206,
        headers: { "Content-Length": "10", "Content-Range": "bytes 0-9/10" },
      });
    });

    try {
      const bucket = s3Bucket({
        S3_ENDPOINT: "https://s3.amazonaws.com",
        S3_BUCKET: "examplebucket",
        S3_REGION: "us-east-1",
        S3_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
        S3_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        S3_FORCE_PATH_STYLE: "false",
      } as unknown as Env);

      const res = await bucket.get("test.txt", { range: { offset: 0, length: 10 } });
      expect(await res!.text()).toBe("0123456789");
      expect(capturedUrl).toBe("https://examplebucket.s3.amazonaws.com/test.txt");
      expect(capturedAuth).toBe(
        "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
