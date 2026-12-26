# Litelane

English | [简体中文](README.zh-CN.md)

Lightweight ZenTao-inspired online project management app built on **Cloudflare Workers + D1 + R2 (or Durable Objects Blobs fallback) + Workers Static Assets**. Designed for R&D teams of up to ~50 members with **bilingual UI (English / 简体中文)**, Light/Dark themes, and zero server maintenance.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/litelane)

> If your GitHub repository URL differs from `hb-0/litelane`, update the `url=` parameter in the deploy button above after pushing.

## Core Features

- **Single-Worker All-in-One Deployment**: Both the React SPA (served via Workers Static Assets with zero Worker CPU cost) and the `/api/*` REST backend live in one Cloudflare Worker.
- **Dual Attachment Storage Modes**:
  - **R2 Mode (Recommended, `wrangler.jsonc`)**: Stores attachments in Cloudflare R2 (10 GB free storage, zero egress fees; default 9 GiB total cap / 25 MiB per file).
  - **DO Blobs Cardless Free Mode (`wrangler.do.jsonc`)**: Stores attachments in Durable Objects SQLite (1 MiB chunks) when R2 is not enabled on your Cloudflare account (default 4 GiB total cap / 10 MiB per file).
- **End-to-End R&D Workflow**:
  - **My Workspace**: Open Bugs / Tasks / Stories assigned to you, project shortcuts, and recent activity feed.
  - **Projects & RBAC**: Project isolation with Owner / Member / Viewer roles, plus System Admin user management and storage quota monitoring.
  - **Stories · Sprints · Tasks · Bugs**: Split Stories into linked Tasks/Bugs, manage Sprint lifecycles (with unfinished item rollover to Backlog or another Sprint on close).
  - **Drag-and-Drop Kanban**: Filter by Sprint, item kind, or assignee; dragging cards across columns maps cleanly to each item type's valid status.
  - **Safe Markdown & Paste Screenshots**: Descriptions and comments support XSS-safe Markdown rendering and `Ctrl+V` clipboard screenshot upload (all attachments are protected by project-level auth).
  - **Bilingual (EN / ZH)**: Instant language switching across both the Web UI and API error responses.

## Local Development & Testing

```bash
npm install
npm run typecheck
npm run build:web
npm test                 # Runs real workerd integration tests for both R2 and DO Blobs modes
```

Start the local dev server:

- **R2 Mode (default)**:
  ```bash
  npm run migrate:local
  npm run dev            # Open http://127.0.0.1:8787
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

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/litelane)

> Cloudflare clones the repository to your GitHub account, automatically provisions the D1 database and R2 bucket, and runs `npm run deploy` (which builds the frontend, deploys the Worker, and applies D1 migrations).

### Option 2: Import Git Repository in Cloudflare Dashboard (Recommended for Easy Updates)

1. Fork or push this repository to your GitHub account.
2. In the Cloudflare Dashboard, go to **Workers & Pages → Create → Import an existing Git repository** and select your repo.
3. Configure the build settings:
   - **Root directory**: leave empty (project root)
   - **Build command**: leave empty (already included in the deploy script)
   - **Deploy command**: change the default `npx wrangler deploy` to:
     - **`npm run deploy`** (if your account has R2 enabled)
     - **`npm run deploy:do`** (cardless free mode using DO Blobs)
     > **Why change the deploy command?** Default `npx wrangler deploy` neither builds `web/dist` nor runs D1 SQL migrations. Using `npm run deploy` (or `npm run deploy:do`) automatically builds the frontend, deploys the Worker, and applies all D1 schema migrations on first deploy and future upgrades.
4. For future upgrades, push or click **Sync fork** on GitHub and Cloudflare will redeploy and migrate automatically.

### Option 3: Manual CLI Deploy

Wrangler 4 automatically creates the D1 database and R2 bucket (in R2 mode) on first deploy and applies migrations:

- **R2 Mode (Recommended)**:
  ```bash
  npm install
  npx wrangler login
  npm run deploy
  ```
- **DO Blobs Cardless Free Mode**:
  ```bash
  npm install
  npx wrangler login
  npm run deploy:do
  ```

> **Tip**: `*.workers.dev` is not directly reachable in mainland China. Bind a custom domain in Cloudflare Dashboard under **Workers & Pages › litelane › Settings › Domains & Routes**.

## Account Setup & Environment Variables

- **First-Time Admin Initialization**: Opening the app for the first time prompts you to create the initial **System Administrator** account.
- **Private Team Mode (`SIGNUP = "closed"`)**: Public sign-up closes automatically after the first admin is created. Admins can add/disable members and reset passwords under **Members & Storage**. Set `"SIGNUP": "open"` in `wrangler.jsonc` / `wrangler.do.jsonc` if you want open self-registration.
- **Storage Quotas**: Adjust `MAX_STORAGE_BYTES` and `MAX_ATTACHMENT_BYTES` in `wrangler.jsonc` / `wrangler.do.jsonc` and redeploy as needed.

## License

[MIT](LICENSE)
