# Litelane MCP 接口文档

[English](mcp.md) | 简体中文

Litelane 内置了**零依赖**、无状态的 **Streamable HTTP** [MCP（Model Context Protocol）](https://modelcontextprotocol.io/) 接口，端点路径为：

```text
POST /api/mcp
```

所有工具内部直接复用现有 REST 路由处理函数，因此项目权限、Bug 复查只读锁、活动日志、站内通知与 Webhook 行为与网页端完全一致。

## 认证方式（个人 API Token）

1. 登录 Litelane，点击右上角进入 **个人资料**。
2. 在 **API Token / MCP 接入** 区域填写名称（如 `Cursor`、`Claude`），选择有效期（`长期有效` / `30 天` / `90 天` / `365 天`）。
3. 点击 **生成 Token** 并立即复制保存（格式为 `lt_...`）。数据库仅保存前缀与 SHA-256 哈希，关闭弹窗后不再显示完整明文。

### Token 管理接口（仅限网页登录会话）

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/auth/tokens` | 获取当前用户的有效 Token 列表（不返回明文或哈希）。 |
| `POST /api/auth/tokens` | 创建 Token（`{ "name": "名称", "expires_in_days": 天数 \| null }`），每用户最多保留 20 个有效 Token。 |
| `DELETE /api/auth/tokens/:id` | 立即吊销指定 Token。 |

> **安全边界**：API Token **不能**用来修改密码，也**不能**用来查询/创建/吊销 API Token。业务接口仍严格遵循该 Token 所属用户的系统角色与项目成员权限（`owner` / `member` / `viewer`）。

## 客户端配置示例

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

### 协议说明

- 传输方式：无状态 **Streamable HTTP**（JSON-RPC 2.0 over `POST /api/mcp`）。
- `GET /api/mcp` 与 `DELETE /api/mcp` 返回 `405 Method Not Allowed`。
- 支持的方法：`initialize`、`notifications/initialized`（返回 `202 Accepted`）、`ping`、`tools/list`、`tools/call` 以及 JSON-RPC 批量请求。
- 支持的协议版本：`2025-11-25`、`2025-06-18`、`2025-03-26`（默认）、`2024-11-05`。
- 多语言：可通过 `Accept-Language: zh-CN` 或 `en` 控制错误消息语言（默认简体中文）。
- 错误处理：`tools/call` 中的业务校验/权限错误按 MCP 规范返回 HTTP `200` + `{ "isError": true, "content": [{ "type": "text", "text": "..." }] }`；未知工具返回 JSON-RPC 错误 `-32602`。

## 快速验证（`curl`）

```bash
curl -sS -X POST https://你的域名/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer lt_你的Token" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }'
```

## 可用工具清单（17 个）

### 工作台与成员

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `get_dashboard` | — | — | 返回 `counts`、`assigned_to_me`、`pending_verify_bugs`、`reported_by_me` 与 `recent_activities`。 |
| `list_users` | — | — | 获取启用中的团队成员列表（用于查询 `assignee_id` / `user_id`）。 |

### 项目

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `list_projects` | — | — | 列出当前用户可访问的项目（含待办计数与当前活跃迭代名）。 |
| `get_project` | `project_id` | — | 获取项目详情、成员列表与工作项统计。 |
| `create_project` | `key`, `name` | `description` | 新建项目（需 `admin` 或 `project_admin` 角色）；`key` 为 2–12 位大写字母或数字且以字母开头。 |
| `update_project` | `project_id` | `name`, `description`, `status`（`active`/`archived`）, `tests_enabled` | 更新项目信息或归档状态（需项目负责人或系统管理员）。 |

### 迭代

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `list_sprints` | `project_id` | — | 列出项目迭代及进度、工时汇总。 |
| `create_sprint` | `project_id`, `name` | `goal`, `start_date`, `end_date`, `status`（`planned`/`active`） | 创建迭代（日期格式 `YYYY-MM-DD`）。 |
| `update_sprint` | `sprint_id` | `name`, `goal`, `start_date`, `end_date`, `status`（`planned`/`active`/`closed`）, `unfinished_action`（`backlog`/`move`）, `target_sprint_id` | 更新迭代，或在关闭时将未完成非 Bug 项退回待办池/顺延至目标迭代。 |
| `get_sprint_burndown` | `sprint_id` | — | 获取迭代每日燃尽图数据（剩余工作项数与剩余工时）。 |

### 工作项（需求 / 任务 / 缺陷）

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `list_items` | `project_id` | `kind`, `status`, `sprint_id`, `module_id`, `label_id`, `assignee_id`, `reporter_id`, `parent_id`, `priority`, `q`, `sort`, `limit`（1–200）, `offset` | 条件筛选与检索；支持 `status="open"`/`"closed_all"`、`sprint_id="backlog"`、`module_id="none"`、`assignee_id="unassigned"` 及编号搜索（如 `12`、`#12`、`PRJ-12`）。 |
| `get_item` | `item_id` | — | 获取工作项完整详情、子项、评论、工时记录、附件列表与活动日志。 |
| `create_item` | `project_id`, `kind`, `title` | `description`, `status`, `priority`（`p0`–`p3`）, `severity`（Bug）, `parent_id`, `sprint_id`, `sprint_ids`, `module_id`, `case_id`, `label_ids`, `assignee_id`, `estimate_hours`, `remaining_hours`, `start_date`（非 Bug）, `due_date` | 创建 `story` / `task` / `bug`。Bug 不支持直接指定迭代，需通过 `parent_id` 关联需求或任务。 |
| `update_item` | `item_id` | `title`, `description`, `status`, `kanban_column`（`todo`/`in_progress`/`review`/`done`）, `priority`, `severity`, `resolution`, `parent_id`, `sprint_id`, `sprint_ids`, `module_id`, `case_id`, `label_ids`, `assignee_id`, `estimate_hours`, `remaining_hours`, `start_date`, `due_date`, `sort_order` | 更新字段、流转状态或跨看板列移动；保留 Bug 复查权限与已解决只读锁。 |
| `batch_update_items` | `project_id`, `item_ids`（1–100） | `status`, `priority`, `assignee_id`, `module_id`, `add_label_ids`, `remove_label_ids`, `add_sprint_id`, `remove_sprint_id` | 批量更新工作项，返回 `{ updated_count, updated_ids, skipped }`。 |

### 评论与工时

| 工具名 | 必填参数 | 可选参数 | 说明 |
| --- | --- | --- | --- |
| `add_comment` | `item_id`, `body` | — | 发表 Markdown 评论（支持 `@username` 提醒并触发通知与 Webhook）。 |
| `log_work` | `item_id`, `spent_hours` | `remaining_hours`, `work_date`, `note` | 登记耗时（`0 < spent_hours <= 1000`）并自动/手动更新剩余工时。 |

## 未暴露的高危操作

为保障数据安全，MCP 接口默认**不暴露**：

- 任何删除操作（删除项目、迭代、工作项、评论、工时、附件）。
- 用户、角色及项目成员管理。
- Webhook、存储后端与数据迁移管理。
- 附件上传与删除。
