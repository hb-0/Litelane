import type { Blobs } from "./blobs";
import type { Limiter } from "./limiter";

export interface Env {
  DB: D1Database;
  /** Primary attachment storage (R2). Key format: `litelane/<project_id>/<attachment_id>`. */
  ATTACHMENTS?: R2Bucket;
  /** Optional Durable Object blob fallback when R2 and S3 are not configured; `withStorage` adapts it onto `ATTACHMENTS`. */
  BLOBS?: DurableObjectNamespace<Blobs>;
  /** Optional S3-compatible object storage (Backblaze B2, Oracle OCI, MinIO, AWS S3, etc.) used when R2 is not bound. */
  S3_ENDPOINT?: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  /** S3 signing region (defaults to `auto`). */
  S3_REGION?: string;
  /** Use path-style URLs (`endpoint/bucket/key`); defaults to `true`. Set `false` for virtual-hosted-style. */
  S3_FORCE_PATH_STYLE?: string;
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
  /** Default trash bin retention days before automatic permanent deletion (defaults to 30). */
  TRASH_RETENTION_DAYS?: string;
}
