# Litelane

English | [简体中文](README.zh-CN.md)

Lightweight ZenTao-inspired online project management app built on **Cloudflare Workers + D1 + R2 (or external S3-compatible storage / Durable Objects Blobs fallback) + Workers Static Assets**. Designed for R&D teams of up to ~50 members with **bilingual UI (English / 简体中文)**, Light/Dark themes, and zero server maintenance.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/Litelane)

> If your GitHub repository URL differs from `hb-0/Litelane`, update the `url=` parameter in the deploy button above after pushing.

## Core Features

- **Single-Worker All-in-One Deployment**: Both the React SPA (served via Workers Static Assets with zero Worker CPU cost) and the `/api/*` REST backend live in one Cloudflare Worker.
- **Three Attachment Storage Modes + Dynamic Switching**:
  > Note: R2 / S3 / DO Blobs **only store attachment files (images, uploaded files, etc.)** under the `litelane/` key prefix (`litelane/<project_id>/<attachment_id>`). All structured data (users, projects, stories/tasks/bugs, sprints, comments, test cases, etc.) is stored in **D1 / SQLite**.
  - **R2 Mode (Recommended, `wrangler.jsonc`)**: Stores attachments in Cloudflare R2 (10 GB free storage, zero egress fees; default 9 GiB total cap / 25 MiB per file).
  - **External S3-Compatible Mode (`wrangler.s3.jsonc`)**: Stores attachments in any S3-compatible bucket (Backblaze B2, Oracle OCI, Cloudflare R2 S3 API, AWS S3, MinIO; default 9 GiB total cap / 25 MiB per file).
  - **DO Blobs Cardless Free Mode (`wrangler.do.jsonc`)**: Stores attachments in Durable Objects SQLite (1 MiB chunks) when R2 is not enabled on your Cloudflare account (default 4 GiB total cap / 10 MiB per file).
  - Admins can also add S3 profiles, switch the active backend, and run **full data migration** (with an optional *clear target prefix `litelane/` first* checkbox) directly under **Settings → Storage**.
- **End-to-End R&D Workflow**:
  - **My Workspace**: Open Bugs / Tasks / Stories assigned to you, project shortcuts, and recent activity feed.
  - **Projects & RBAC**: Project isolation with Owner / Member / Viewer roles, plus System Admin user management and storage quota monitoring.
  - **Stories · Sprints · Tasks · Bugs**: Split Stories into linked Tasks/Bugs, manage Sprint lifecycles (with unfinished item rollover to Backlog or another Sprint on close).
  - **Drag-and-Drop Kanban**: Filter by Sprint, item kind, or assignee; dragging cards across columns maps cleanly to each item type's valid status.
  - **Safe Markdown & Paste Screenshots**: Descriptions and comments support XSS-safe Markdown rendering and `Ctrl+V` clipboard screenshot upload (all attachments are protected by project-level auth).
  - **Built-in MCP Server (`/api/mcp`)**: Zero-dependency stateless Streamable HTTP MCP endpoint authenticated by personal API tokens, exposing 17 core R&D tools with full RBAC enforcement (see [docs/mcp.md](docs/mcp.md)).
  - **Bilingual (EN / ZH)**: Instant language switching across both the Web UI and API error responses.

## Screenshots

### My Workspace

![Litelane My Workspace](.github/assets/workspace-en.jpg)

### Sprints & Burndown Chart

![Litelane Sprints and Burndown Chart](.github/assets/sprint-burndown-en.jpg)

### Drag-and-Drop Kanban

![Litelane Kanban Board](.github/assets/kanban-en.jpg)

### Story Detail & Traceability

![Litelane Story Detail](.github/assets/story-detail-en.jpg)

### Test Management & Sprint Runs

![Litelane Test Management](.github/assets/test-runs-en.jpg)

## Local Development & Testing

```bash
npm install
npm run typecheck
npm run build:web
npm test                 # Runs real workerd integration tests for R2, DO Blobs, and S3 modes
```

Start the local dev server:

- **R2 Mode (default)**:
  ```bash
  npm run migrate:local
  npm run dev            # Open http://127.0.0.1:8787
  ```
- **External S3-Compatible Mode** (configure `S3_*` vars in `.dev.vars`):
  ```bash
  npm run migrate:local:s3
  npm run dev:s3         # Open http://127.0.0.1:8787
  ```
- **DO Blobs Cardless Free Mode**:
  ```bash
  npm run migrate:local:do
  npm run dev:do         # Open http://127.0.0.1:8787
  ```
- **Optional Frontend HMR** (in a second terminal, proxies `/api` to `http://127.0.0.1:8787`):
  ```bash
  npm run dev:web        # Open http://localhost:5173
  ```

## Deploy to Cloudflare

### Option 1: One-Click Deploy (Fastest)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/Litelane)

> Cloudflare clones the repository to your GitHub account, automatically provisions the D1 database and R2 bucket, and runs `npm run deploy` (which builds the frontend, deploys the Worker, and applies D1 migrations).

### Option 2: Import Git Repository in Cloudflare Dashboard (Recommended for Easy Updates)

1. Fork or push this repository to your GitHub account.
2. In the Cloudflare Dashboard, go to **Workers & Pages → Create → Import an existing Git repository** and select your repo.
3. Configure the build settings:
   - **Root directory**: leave empty (project root)
   - **Build command**: leave empty (already included in the deploy script)
   - **Deploy command**: change the default `npx wrangler deploy` to:
     - **`npm run deploy`** (if your account has R2 enabled)
     - **`npm run deploy:s3`** (external S3-compatible storage — configure `S3_*` secrets first)
     - **`npm run deploy:do`** (cardless free mode using DO Blobs)
     > **Why change the deploy command?** Default `npx wrangler deploy` neither builds `web/dist` nor runs D1 SQL migrations. Using `npm run deploy` (or `:s3` / `:do`) automatically builds the frontend, deploys the Worker, and applies all D1 schema migrations on first deploy and future upgrades.
4. For future upgrades, push or click **Sync fork** on GitHub and Cloudflare will redeploy and migrate automatically.

### Option 3: Manual CLI Deploy

Wrangler 4 automatically creates the D1 database and R2 bucket (in R2 mode) on first deploy and applies migrations:

- **R2 Mode (Recommended)**:
  ```bash
  npm install
  npx wrangler login
  npm run deploy
  ```
- **External S3-Compatible Storage Mode (no R2 required — Backblaze B2 / Oracle OCI / AWS S3 / MinIO, etc.)**:
  ```bash
  npm install
  npx wrangler login

  # Required secrets (Backblaze B2 example)
  npx wrangler secret put S3_ENDPOINT -c wrangler.s3.jsonc          # e.g. https://s3.us-west-004.backblazeb2.com
  npx wrangler secret put S3_BUCKET -c wrangler.s3.jsonc            # bucket name
  npx wrangler secret put S3_ACCESS_KEY_ID -c wrangler.s3.jsonc     # Key ID / Access Key
  npx wrangler secret put S3_SECRET_ACCESS_KEY -c wrangler.s3.jsonc # Application Key / Secret Key

  # Optional
  npx wrangler secret put S3_REGION -c wrangler.s3.jsonc            # defaults to auto; e.g. us-west-004
  # S3_FORCE_PATH_STYLE defaults to true; set to false for virtual-hosted-style endpoints

  npm run deploy:s3
  ```

  | Provider | `S3_ENDPOINT` example | `S3_REGION` example | `S3_FORCE_PATH_STYLE` |
  | --- | --- | --- | --- |
  | Backblaze B2 (10 GB free, no card) | `https://s3.<region>.backblazeb2.com` | bucket region (e.g. `us-west-004`) | `true` (default) |
  | Oracle Cloud (20 GB Always Free) | `https://<namespace>.compat.objectstorage.<region>.oraclecloud.com` | bucket region (e.g. `ap-tokyo-1`) | `true` (default) |
  | Cloudflare R2 (S3 API) | `https://<account_id>.r2.cloudflarestorage.com` | `auto` (default) | `true` (default) |
  | Self-hosted MinIO | `https://minio.example.com` | `us-east-1` | `true` (default) |

- **DO Blobs Cardless Free Mode**:
  ```bash
  npm install
  npx wrangler login
  npm run deploy:do
  ```

> **Tip**: `*.workers.dev` is not directly reachable in mainland China. Bind a custom domain in Cloudflare Dashboard under **Workers & Pages › litelane › Settings › Domains & Routes**.

## Self-Hosting with `cloudflare/workerd` in Docker (One Command)

A pre-bundled multi-arch image (`linux/amd64` and `linux/arm64`) built on Cloudflare's official **`docker.io/cloudflare/workerd:latest`** image is configured with **automatic schema initialization on first boot** — no Node.js install, no bundling step, no hand-written config, and no manual SQL migrations.

### One-Command Start (All-Local Storage)

```bash
mkdir -p data && sudo chown 65532:65532 data
docker run -d --name litelane --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v $(pwd)/data:/data \
  ghcr.io/hb-0/litelane:latest
```

> `docker.io/cloudflare/workerd` runs as `nonroot` (UID/GID `65532`), so grant ownership of `./data` to `65532:65532` before starting. Open `http://127.0.0.1:8787` to create the first admin account.

### S3 Hybrid Mode (Recommended for Small-Disk VPS)

Copy [wrangler.workerd.jsonc](wrangler.workerd.jsonc), remove `r2_buckets`, add `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (plus optional `S3_REGION` / `S3_FORCE_PATH_STYLE`) under `vars`, and mount it:

```bash
docker run -d --name litelane --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v $(pwd)/data:/data \
  -v $(pwd)/wrangler.jsonc:/app/wrangler.jsonc:ro \
  ghcr.io/hb-0/litelane:latest
```

### Self-Hosting Notes

- **Local Build & Image Publishing**: Tagging `v*` (or running [docker-image.yml](.github/workflows/docker-image.yml) manually) publishes images to GHCR. To build locally from source, run `docker build -t litelane .` at the project root.
- **HTTPS & Reverse Proxy**: Bind only to `127.0.0.1:8787` and place Caddy or Nginx in front for TLS (raise max request body size, e.g. `client_max_body_size 32m;`).
- **Backups**: Back up the host `./data` directory regularly (all data in all-local mode; SQLite metadata in S3 hybrid mode).

## Account Setup & Environment Variables

- **First-Time Admin Initialization**: Opening the app for the first time prompts you to create the initial **System Administrator** account.
- **Private Team Mode (`SIGNUP = "closed"`)**: Public sign-up closes automatically after the first admin is created. Admins can add/disable members and reset passwords under **Members & Storage**. Set `"SIGNUP": "open"` in `wrangler.jsonc` / `wrangler.do.jsonc` if you want open self-registration.
- **Storage Quotas**: Adjust `MAX_STORAGE_BYTES` and `MAX_ATTACHMENT_BYTES` in `wrangler.jsonc` / `wrangler.do.jsonc` and redeploy as needed.

## MCP Integration

Litelane exposes a stateless **Streamable HTTP** MCP endpoint at `POST /api/mcp` with zero extra deployment or dependencies.

1. Open **Profile → API Tokens / MCP** in the Web UI to create a personal API token (`lt_...`).
2. Add the endpoint to your MCP client (Cursor, Claude Desktop, VS Code, etc.):

```json
{
  "mcpServers": {
    "litelane": {
      "type": "http",
      "url": "https://your-litelane-domain.example/api/mcp",
      "headers": {
        "Authorization": "Bearer lt_your_token_here"
      }
    }
  }
}
```

- Exposes 17 core tools (dashboard, users, projects, sprints, burndown, work items CRUD/batch, comments, and work logs) under the token owner's exact permissions.
- Intentionally excludes destructive and admin operations (deletes, user/member management, webhooks, storage admin).
- See [docs/mcp.md](docs/mcp.md) for the full tool reference and protocol details.

## License

[MIT](LICENSE)
