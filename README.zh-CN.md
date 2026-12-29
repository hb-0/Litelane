# Litelane

[English](README.md) | 简体中文

基于 **Cloudflare Workers + D1 + R2（或外部 S3 兼容存储 / Durable Objects Blobs 免绑卡兜底）+ Workers Static Assets** 的轻量级类禅道在线项目管理软件，面向 50 人以内研发团队，开箱支持**中英双语（简体中文 / English）**与亮/暗色主题，零服务器运维。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/Litelane)

> 如将仓库推送到你自己的 GitHub 路径，请将上方一键部署按钮中的 `hb-0/Litelane` 替换为你的仓库地址。

## 核心功能

- **单 Worker 一体化部署**：前端 SPA（Workers Static Assets，免 Worker CPU 消耗）与后端 `/api/*` 运行在同一个 Cloudflare Worker 内。
- **三存储模式与动态切换**：
  > 说明：R2 / 外部 S3 / DO Blobs **仅存放附件文件（图片、上传文件等）**，对象 Key 统一为 `litelane/<project_id>/<attachment_id>`；用户、项目、需求/任务/缺陷、迭代、评论、测试用例等结构化数据均存放在 **D1 / SQLite** 中。
  - **R2 完整版（推荐，`wrangler.jsonc`）**：使用 Cloudflare R2 存附件（10 GB 免费空间 + 零出站流量费，默认总上限 9 GiB / 单文件 25 MiB）。
  - **外部 S3 兼容存储版（`wrangler.s3.jsonc`）**：支持 Backblaze B2、Oracle OCI、Cloudflare R2（S3 接口）、AWS S3、MinIO 等任意 S3 兼容对象存储（默认总上限 9 GiB / 单文件 25 MiB）。
  - **DO Blobs 免绑卡纯免费版（`wrangler.do.jsonc`）**：未开通 R2 时自动用 Durable Objects SQLite（1 MiB 分片）兜底存附件（默认总上限 4 GiB / 单文件 10 MiB）。
  - 系统管理员可在「系统设置 → 存储管理」中直接添加 S3 配置、测试连通性、动态切换当前后端，以及执行**全量数据迁移**（支持勾选是否先清空目标库 `litelane/` 前缀对象）。
- **核心研发闭环**：
  - **我的地盘**：指派给我的待办 Bug / 任务 / 需求汇总、参与项目快捷入口与近期动态。
  - **项目与权限**：多项目隔离、项目管理员（Owner）/ 成员（Member）/ 只读（Viewer）角色，系统管理员可管理团队成员并查看附件存储用量。
  - **需求（Story）· 迭代（Sprint）· 任务（Task）· 缺陷（Bug）**：支持需求拆分子任务/关联 Bug、迭代开启与关闭（关闭时可将未完成工作项一键退回待办池或顺延至下一迭代）。
  - **拖拽看板（Kanban）**：按迭代、类型、指派人筛选，跨列拖拽自动按工作项类型流转合法状态。
  - **安全 Markdown 与粘贴截图上传**：描述与评论均支持无 XSS 风险的 Markdown 渲染及 `Ctrl+V` 直接粘贴截图上传（所有附件均受项目权限保护）。
  - **内置 MCP 接口（`/api/mcp`）**：零依赖无状态 Streamable HTTP MCP 端点，配合个人 API Token（`lt_...`）开放 17 个核心研发工具并严格继承权限（详见 [docs/mcp.zh-CN.md](docs/mcp.zh-CN.md)）。
  - **中英双语**：前后端界面与 API 报错实时切换简体中文 / English。

## 界面预览

### 我的地盘

![Litelane 我的地盘](.github/assets/workspace.jpg)

### 迭代与燃尽图

![Litelane 迭代与燃尽图](.github/assets/sprint-burndown.jpg)

### 拖拽看板

![Litelane 拖拽看板](.github/assets/kanban.jpg)

### 需求详情与关联追踪

![Litelane 需求详情与关联追踪](.github/assets/story-detail.jpg)

### 测试管理与迭代执行

![Litelane 测试管理与迭代执行](.github/assets/test-runs.jpg)

## 本地开发与测试

```bash
npm install
npm run typecheck
npm run build:web
npm test                 # 在真实 workerd 运行时同时测试 R2、DO Blobs 与 S3 三种模式
```

启动本地开发环境：

- **R2 模式（默认）**：
  ```bash
  npm run migrate:local
  npm run dev            # 浏览器打开 http://127.0.0.1:8787
  ```
- **外部 S3 兼容存储模式**（需在 `.dev.vars` 中配置 `S3_*` 变量）：
  ```bash
  npm run migrate:local:s3
  npm run dev:s3         # 浏览器打开 http://127.0.0.1:8787
  ```
- **免绑卡 DO Blobs 模式**：
  ```bash
  npm run migrate:local:do
  npm run dev:do         # 浏览器打开 http://127.0.0.1:8787
  ```
- **可选：前端热更新开发**（新开终端，自动将 `/api` 代理至 `http://127.0.0.1:8787`）：
  ```bash
  npm run dev:web        # 浏览器打开 http://localhost:5173
  ```

## 部署到 Cloudflare

### 方式一：一键部署（最快上手）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/Litelane)

> 点击按钮后，Cloudflare 会将仓库复制到你的 GitHub 账号下，自动创建 D1 数据库与 R2 存储桶，并执行 `npm run deploy`（自动构建前端、部署 Worker 并执行 D1 建表迁移）。

### 方式二：在 Cloudflare 控制台导入 Git 仓库（推荐长期自用，便于自动升级）

1. 将本仓库推送（或 Fork）到你的 GitHub 账号下。
2. 打开 Cloudflare 控制台 **Workers & Pages → 创建 → 导入现有 Git 存储库**，选择你的仓库。
3. 修改构建配置：
   - **根目录（Root directory）**：留空（仓库根目录）
   - **构建命令（Build command）**：留空（已包含在部署脚本内）
   - **部署命令（Deploy command）**：将默认的 `npx wrangler deploy` 改为：
     - **`npm run deploy`**（账户已开通 R2，推荐）
     - **`npm run deploy:s3`**（外部 S3 兼容存储版，需先在控制台配置 `S3_*` Secret）
     - **`npm run deploy:do`**（账户未开通 R2，免绑卡 DO Blobs 兜底版）
     > **为什么要修改部署命令？** 默认的 `npx wrangler deploy` 既不会构建前端 `web/dist`，也**不会执行 D1 建表迁移**；改为 `npm run deploy`（或 `:s3` / `:do`）后，每次部署都会自动构建前端、发布 Worker 并同步最新表结构。
4. 后续升级只需在 GitHub 推送代码或点击 **Sync fork**，Cloudflare 就会自动重新部署并同步表结构。

### 方式三：本地命令行手动部署

Wrangler 4 首次部署时会自动创建所需的 D1 数据库与 R2 存储桶（R2 版）并执行表迁移：

- **账户已开通 R2（推荐）**：
  ```bash
  npm install
  npx wrangler login
  npm run deploy
  ```
- **外部 S3 兼容存储版（无需开通 R2，可接 Backblaze B2 / Oracle OCI / AWS S3 / MinIO 等）**：
  ```bash
  npm install
  npx wrangler login

  # 配置 4 个必填 Secret（以 Backblaze B2 为例）
  npx wrangler secret put S3_ENDPOINT -c wrangler.s3.jsonc          # 如 https://s3.us-west-004.backblazeb2.com
  npx wrangler secret put S3_BUCKET -c wrangler.s3.jsonc            # 存储桶名称
  npx wrangler secret put S3_ACCESS_KEY_ID -c wrangler.s3.jsonc     # Key ID / Access Key
  npx wrangler secret put S3_SECRET_ACCESS_KEY -c wrangler.s3.jsonc # Application Key / Secret Key

  # 可选（通常 B2 / Oracle / MinIO 需按实际区域设置 S3_REGION）
  npx wrangler secret put S3_REGION -c wrangler.s3.jsonc            # 默认 auto；如 us-west-004
  # S3_FORCE_PATH_STYLE 默认 true（path-style）；若服务商仅支持 virtual-hosted-style，请设为 false

  npm run deploy:s3
  ```

  | 服务商 | `S3_ENDPOINT` 示例 | `S3_REGION` 示例 | `S3_FORCE_PATH_STYLE` |
  | --- | --- | --- | --- |
  | Backblaze B2（免绑卡 10 GB） | `https://s3.<region>.backblazeb2.com` | 对应区域（如 `us-west-004`） | `true`（默认） |
  | Oracle Cloud（20 GB Always Free） | `https://<namespace>.compat.objectstorage.<region>.oraclecloud.com` | 对应区域（如 `ap-tokyo-1`） | `true`（默认） |
  | Cloudflare R2（S3 接口） | `https://<account_id>.r2.cloudflarestorage.com` | `auto`（默认） | `true`（默认） |
  | 自建 MinIO | `https://minio.example.com` | `us-east-1` | `true`（默认） |

- **账户未开通 R2（免绑卡纯免费版）**：
  ```bash
  npm install
  npx wrangler login
  npm run deploy:do
  ```

> **提示**：中国大陆无法直连 `*.workers.dev`，请在 Cloudflare 控制台 **Workers & Pages › litelane › Settings › Domains & Routes** 为 Worker 绑定自定义域名。

## 使用 `cloudflare/workerd` 容器自托管（VPS / Docker，一条命令）

已基于 Cloudflare 官方开源镜像 **`docker.io/cloudflare/workerd:latest`** 配置双架构（`linux/amd64` 与 `linux/arm64`）容器镜像，内置首次启动**自动建表**逻辑——**无需安装 Node、无需打包源码、无需手写配置、也无需手动跑 SQL 迁移**。

### 一条命令启动（全本地存储模式）

```bash
mkdir -p data && sudo chown 65532:65532 data
docker run -d --name litelane --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v $(pwd)/data:/data \
  ghcr.io/hb-0/litelane:latest
```

> 说明：`docker.io/cloudflare/workerd` 以 `nonroot`（UID/GID `65532`）运行，因此首次创建 `./data` 目录时需授权给 `65532:65532`。启动后访问 `http://127.0.0.1:8787` 即可初始化第一个管理员账号。

### S3 混合模式（小硬盘 VPS 推荐）

从 [wrangler.workerd.jsonc](wrangler.workerd.jsonc) 复制一份 `wrangler.jsonc`，删掉 `r2_buckets` 并在 `vars` 中填入 `S3_ENDPOINT`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`（及可选的 `S3_REGION` / `S3_FORCE_PATH_STYLE`）后挂载覆盖即可：

```bash
docker run -d --name litelane --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v $(pwd)/data:/data \
  -v $(pwd)/wrangler.jsonc:/app/wrangler.jsonc:ro \
  ghcr.io/hb-0/litelane:latest
```

### 自托管注意事项

- **镜像发布与本地构建**：发布 `v*` 标签（或手动触发 [docker-image.yml](.github/workflows/docker-image.yml)）会自动推送镜像到 GHCR；如需本地修改源码构建，在项目根目录执行 `docker build -t litelane .` 即可。
- **HTTPS 与反向代理**：建议只监听 `127.0.0.1:8787`，前置 Caddy 或 Nginx 配置 HTTPS（并适当调大上传体积限制，如 Nginx 的 `client_max_body_size 32m;`）。
- **数据备份**：请定期备份宿主机 `./data` 目录（全本地模式备份全部数据；S3 混合模式备份轻量的 SQLite 元数据）。

## 账号初始化与环境变量

- **首个管理员初始化**：首次部署后访问站点会直接引导创建第一个**系统管理员**账号。
- **团队私有模式（默认 `SIGNUP = "closed"`）**：首个管理员创建完成后自动关闭公开注册，后续由管理员在「成员与存储」页添加/禁用团队成员或重置密码；如需开放自助注册，可将 `wrangler.jsonc` / `wrangler.do.jsonc` 中的 `SIGNUP` 改为 `"open"`。
- **附件配额控制**：可在 `wrangler.jsonc` / `wrangler.do.jsonc` 中按需调整 `MAX_STORAGE_BYTES`（总空间上限）与 `MAX_ATTACHMENT_BYTES`（单文件上限）后重新部署生效。

## MCP 接入

Litelane 内置无状态 **Streamable HTTP** MCP 端点 `POST /api/mcp`，无需额外部署或引入依赖。

1. 登录后在右上角 **个人资料 → API Token / MCP 接入** 中生成个人 Token（`lt_...`）。
2. 将以下配置填入 AI 客户端（Cursor / Claude / VS Code 等）：

```json
{
  "mcpServers": {
    "litelane": {
      "type": "http",
      "url": "https://你的域名/api/mcp",
      "headers": {
        "Authorization": "Bearer lt_你的Token"
      }
    }
  }
}
```

- 开放 17 个核心工具（工作台、成员、项目、迭代、燃尽图、工作项查询/创建/更新/批量更新、评论、工时），严格继承当前账号权限。
- 默认不暴露删除操作、用户/成员管理、Webhook 及存储管理等高危接口。
- 完整工具参数与协议说明见 [docs/mcp.zh-CN.md](docs/mcp.zh-CN.md)。

## 开源协议

[MIT](LICENSE)
