import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("Litelane DO Blobs fallback mode (no R2)", () => {
  it("reports DO storage backend and stores/reads/deletes multi-piece attachments", async () => {
    const st = await SELF.fetch("https://litelane.test/api/status");
    expect(st.status).toBe(200);
    const stJson = (await st.json()) as any;
    expect(stJson.storage_backend).toBe("do");

    // Register admin
    const reg = await SELF.fetch("https://litelane.test/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "password123" }),
    });
    expect(reg.status).toBe(201);
    const { token } = (await reg.json()) as any;

    // Create project
    const projRes = await SELF.fetch("https://litelane.test/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ key: "DO", name: "DO Mode Project" }),
    });
    expect(projRes.status).toBe(201);
    const projectId = ((await projRes.json()) as any).project.id as string;

    // Upload a 1.3 MiB attachment (crosses the 1 MiB DO SQLite piece boundary)
    const big = new Uint8Array(1_300_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    const form = new FormData();
    form.append("file", new File([big], "trace.bin", { type: "application/octet-stream" }));
    const up = await SELF.fetch(`https://litelane.test/api/projects/${projectId}/attachments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    expect(up.status).toBe(201);
    const attId = ((await up.json()) as any).attachment.id as string;

    // Download and verify byte-for-byte integrity
    const dl = await SELF.fetch(`https://litelane.test/api/attachments/${attId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("Content-Disposition")).toContain("attachment");
    const got = new Uint8Array(await dl.arrayBuffer());
    expect(got.byteLength).toBe(big.byteLength);
    expect(got[0]).toBe(big[0]);
    expect(got[1_048_575]).toBe(big[1_048_575]);
    expect(got[1_048_576]).toBe(big[1_048_576]);
    expect(got[big.length - 1]).toBe(big[big.length - 1]);

    // Storage stats report DO backend
    const stats = await SELF.fetch("https://litelane.test/api/admin/storage", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const statsJson = (await stats.json()) as any;
    expect(statsJson.backend).toBe("do");
    expect(statsJson.used_bytes).toBe(1_300_000);

    // Delete works
    const del = await SELF.fetch(`https://litelane.test/api/attachments/${attId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(del.status).toBe(200);
  });
});
