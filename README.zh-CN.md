# Litelane

[English](README.md) | 简体中文

基于 **Cloudflare Workers + D1 + R2（或 Durable Objects Blobs 免绑卡兜底）+ Workers Static Assets** 的轻量级类禅道在线项目管理软件，面向 50 人以内研发团队，开箱支持**中英双语（简体中文 / English）**与亮/暗色主题，零服务器运维。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/litelane)

> 如将仓库推送到你自己的 GitHub 路径，请将上方一键部署按钮中的 `hb-0/litelane` 替换为你的仓库地址。

## 核心功能

- **单 Worker 一体化部署**：前端 SPA（Workers Static Assets，免 Worker CPU 消耗）与后端 `/api/*` 运行在同一个 Cloudflare Worker 内。
- **双存储模式自动适配**：
  - **R2 完整版（推荐，`wrangler.jsonc`）**：使用 Cloudflare R2 存附件（10 GB 免费空间 + 零出站流量费，默认总上限 9 GiB / 单文件 25 MiB）。
  - **DO Blobs 免绑卡纯免费版（`wrangler.do.jsonc`）**：未开通 R2 时自动用 Durable Objects SQLite（1 MiB 分片）兜底存附件（默认总上限 4 GiB / 单文件 10 MiB）。
- **核心研发闭环**：
  - **我的地盘**：指派给我的待办 Bug / 任务 / 需求汇总、参与项目快捷入口与近期动态。
  - **项目与权限**：多项目隔离、项目管理员（Owner）/ 成员（Member）/ 只读（Viewer）角色，系统管理员可管理团队成员并查看附件存储用量。
  - **需求（Story）· 迭代（Sprint）· 任务（Task）· 缺陷（Bug）**：支持需求拆分子任务/关联 Bug、迭代开启与关闭（关闭时可将未完成工作项一键退回待办池或顺延至下一迭代）。
  - **拖拽看板（Kanban）**：按迭代、类型、指派人筛选，跨列拖拽自动按工作项类型流转合法状态。
  - **安全 Markdown 与粘贴截图上传**：描述与评论均支持无 XSS 风险的 Markdown 渲染及 `Ctrl+V` 直接粘贴截图上传（所有附件均受项目权限保护）。
  - **中英双语**：前后端界面与 API 报错实时切换简体中文 / English。

## 本地开发与测试

```bash
npm install
npm run typecheck
npm run build:web
npm test                 # 在真实 workerd 运行时同时测试 R2 与 DO Blobs 双模式
```

启动本地开发环境：

- **R2 模式（默认）**：
  ```bash
  npm run migrate:local
  npm run dev            # 浏览器打开 http://127.0.0.1:8787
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

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hb-0/litelane)

> 点击按钮后，Cloudflare 会将仓库复制到你的 GitHub 账号下，自动创建 D1 数据库与 R2 存储桶，并执行 `npm run deploy`（自动构建前端、部署 Worker 并执行 D1 建表迁移）。

### 方式二：在 Cloudflare 控制台导入 Git 仓库（推荐长期自用，便于自动升级）

1. 将本仓库推送（或 Fork）到你的 GitHub 账号下。
2. 打开 Cloudflare 控制台 **Workers & Pages → 创建 → 导入现有 Git 存储库**，选择你的仓库。
3. 修改构建配置：
   - **根目录（Root directory）**：留空（仓库根目录）
   - **构建命令（Build command）**：留空（已包含在部署脚本内）
   - **部署命令（Deploy command）**：将默认的 `npx wrangler deploy` 改为：
     - **`npm run deploy`**（账户已开通 R2，推荐）
     - **`npm run deploy:do`**（账户未开通 R2，免绑卡 DO Blobs 兜底版）
     > **为什么要修改部署命令？** 默认的 `npx wrangler deploy` 既不会构建前端 `web/dist`，也**不会执行 D1 建表迁移**；改为 `npm run deploy`（或 `npm run deploy:do`）后，每次部署都会自动构建前端、发布 Worker 并同步最新表结构。
4. 后续升级只需在 GitHub 推送代码或点击 **Sync fork**，Cloudflare 就会自动重新部署并同步表结构。

### 方式三：本地命令行手动部署

Wrangler 4 首次部署时会自动创建所需的 D1 数据库与 R2 存储桶（R2 版）并执行表迁移：

- **账户已开通 R2（推荐）**：
  ```bash
  npm install
  npx wrangler login
  npm run deploy
  ```
- **账户未开通 R2（免绑卡纯免费版）**：
  ```bash
  npm install
  npx wrangler login
  npm run deploy:do
  ```

> **提示**：中国大陆无法直连 `*.workers.dev`，请在 Cloudflare 控制台 **Workers & Pages › litelane › Settings › Domains & Routes** 为 Worker 绑定自定义域名。

## 账号初始化与环境变量

- **首个管理员初始化**：首次部署后访问站点会直接引导创建第一个**系统管理员**账号。
- **团队私有模式（默认 `SIGNUP = "closed"`）**：首个管理员创建完成后自动关闭公开注册，后续由管理员在「成员与存储」页添加/禁用团队成员或重置密码；如需开放自助注册，可将 `wrangler.jsonc` / `wrangler.do.jsonc` 中的 `SIGNUP` 改为 `"open"`。
- **附件配额控制**：可在 `wrangler.jsonc` / `wrangler.do.jsonc` 中按需调整 `MAX_STORAGE_BYTES`（总空间上限）与 `MAX_ATTACHMENT_BYTES`（单文件上限）后重新部署生效。

## 开源协议

[MIT](LICENSE)
