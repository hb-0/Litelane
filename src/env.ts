import type { Blobs } from "./blobs";
import type { Limiter } from "./limiter";

export interface Env {
  DB: D1Database;
  /** Primary attachment storage (R2). Key format: `p/<project_id>/<attachment_id>`. */
  ATTACHMENTS?: R2Bucket;
  /** Optional Durable Object blob fallback when R2 is not bound; `withStorage` adapts it onto `ATTACHMENTS`. */
  BLOBS?: DurableObjectNamespace<Blobs>;
  LIMITER: DurableObjectNamespace<Limiter>;
  /** Static frontend assets binding (Cloudflare Workers Static Assets). */
  ASSETS?: Fetcher;
  /** Defaults to `closed` (only first account can self-register as admin); set `open` to allow public sign-up. */
  SIGNUP?: string;
  /** Total attachment storage cap across the instance in bytes. */
  MAX_STORAGE_BYTES?: string;
  /** Maximum size of a single uploaded attachment in bytes. */
  MAX_ATTACHMENT_BYTES?: string;
  /** Optional DO location hint (`apac`, `weur`, `enam`, etc.). */
  LOCATION_HINT?: string;
  /** Optional comma-separated CORS origins for API access. */
  ALLOWED_ORIGINS?: string;
}
