import React, { useCallback, useEffect, useState } from "react";
import { apiFetch, formatTime } from "../api";
import { t } from "../i18n";
import type { Lang } from "../types";
import { Select } from "./Select";

interface ApiTokenItem {
  id: string;
  name: string;
  token_prefix: string;
  last_used_at: number | null;
  expires_at: number | null;
  created_at: number;
}

export const ApiTokensPanel: React.FC<{ lang: Lang }> = ({ lang }) => {
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [expiryDays, setExpiryDays] = useState<string>("0");
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"token" | "config" | null>(null);
  const [error, setError] = useState("");

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ tokens: ApiTokenItem[] }>("/api/auth/tokens");
      setTokens(res.tokens);
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setError("");
    setCreating(true);
    try {
      const days = Number(expiryDays);
      const res = await apiFetch<{ token: string; api_token: ApiTokenItem }>("/api/auth/tokens", {
        method: "POST",
        body: { name: trimmed, expires_in_days: days > 0 ? days : null },
      });
      setCreatedToken(res.token);
      setCopiedKey(null);
      setName("");
      setTokens((prev) => [res.api_token, ...prev]);
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    setError("");
    try {
      await apiFetch(`/api/auth/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
      setTokens((prev) => prev.filter((item) => item.id !== id));
    } catch (err: any) {
      setError(err?.message ?? "Failed");
    }
  }

  async function copyText(text: string, key: "token" | "config") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      setError("Clipboard unavailable");
    }
  }

  const mcpUrl = `${window.location.origin}/api/mcp`;
  const mcpConfigSnippet = createdToken
    ? JSON.stringify(
        {
          mcpServers: {
            litelane: {
              type: "http",
              url: mcpUrl,
              headers: { Authorization: `Bearer ${createdToken}` },
            },
          },
        },
        null,
        2,
      )
    : "";

  return (
    <div style={{ marginTop: 18, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{t(lang, "apiTokens")}</h3>
        <code style={{ fontSize: 11.5, color: "var(--muted)" }}>{mcpUrl}</code>
      </div>
      <div className="field-hint" style={{ marginBottom: 10 }}>{t(lang, "apiTokensHint")}</div>

      {error && <div className="error-banner" style={{ marginBottom: 10 }}>{error}</div>}

      <form onSubmit={handleCreate} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input
          className="input"
          style={{ flex: "1 1 160px", minWidth: 140 }}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t(lang, "apiTokenNamePlaceholder")}
          maxLength={64}
          required
        />
        <Select
          variant="inline"
          style={{ minWidth: 112 }}
          value={expiryDays}
          onChange={setExpiryDays}
          options={[
            { value: "0", label: t(lang, "apiTokenNeverExpire") },
            { value: "30", label: t(lang, "apiTokenDays30") },
            { value: "90", label: t(lang, "apiTokenDays90") },
            { value: "365", label: t(lang, "apiTokenDays365") },
          ]}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={creating || !name.trim()}>
          {t(lang, "apiTokenCreate")}
        </button>
      </form>

      {createdToken && (
        <div
          style={{
            marginBottom: 12,
            padding: 10,
            borderRadius: 8,
            border: "1px solid var(--border)",
            background: "var(--surface-low)",
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--warn)", marginBottom: 6 }}>
            {t(lang, "apiTokenCreatedOnce")}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <code
              style={{
                flex: 1,
                padding: "5px 8px",
                borderRadius: 6,
                background: "var(--surface)",
                border: "1px solid var(--border)",
                fontSize: 12,
                wordBreak: "break-all",
              }}
            >
              {createdToken}
            </code>
            <button type="button" className="btn btn-sm" onClick={() => copyText(createdToken, "token")}>
              {copiedKey === "token" ? t(lang, "copied") : t(lang, "copy")}
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{t(lang, "mcpConfigExample")}</span>
            <button type="button" className="btn btn-xs" onClick={() => copyText(mcpConfigSnippet, "config")}>
              {copiedKey === "config" ? t(lang, "copied") : t(lang, "copy")}
            </button>
          </div>
          <pre
            style={{
              margin: 0,
              padding: 8,
              borderRadius: 6,
              background: "var(--surface)",
              border: "1px solid var(--border)",
              fontSize: 11.5,
              overflowX: "auto",
            }}
          >
            {mcpConfigSnippet}
          </pre>
        </div>
      )}

      {loading ? (
        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>...</div>
      ) : tokens.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{t(lang, "apiTokenEmpty")}</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 190, overflowY: "auto" }}>
          {tokens.map((tok) => (
            <div
              key={tok.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--surface-low)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span>{tok.name}</span>
                  <code style={{ fontSize: 11.5, color: "var(--muted)" }}>{tok.token_prefix}…</code>
                </div>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                  {t(lang, "apiTokenCreatedAt")} {formatTime(tok.created_at, lang)}
                  {" · "}
                  {tok.last_used_at
                    ? `${t(lang, "apiTokenLastUsed")} ${formatTime(tok.last_used_at, lang)}`
                    : t(lang, "apiTokenNeverUsed")}
                  {tok.expires_at ? ` · ${t(lang, "apiTokenExpiresAt")} ${formatTime(tok.expires_at, lang)}` : ""}
                </div>
              </div>
              <button type="button" className="btn btn-danger btn-xs" onClick={() => handleRevoke(tok.id)}>
                {t(lang, "revoke")}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
