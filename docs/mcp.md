# Litelane MCP Server

English | [简体中文](mcp.zh-CN.md)

Litelane includes a zero-dependency, stateless **Streamable HTTP** [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) endpoint at:

```text
POST /api/mcp
```

It reuses existing REST route handlers internally, so project RBAC, bug verification locks, activity logs, notifications, and webhooks behave identically to the Web UI.

## Authentication (Personal API Token)

1. Sign in to Litelane and open **Profile** (top-right menu).
2. Under **API Tokens / MCP**, enter a token name (e.g., `Cursor`, `Claude`) and choose an expiration (`Never expires`, `30 days`, `90 days`, or `365 days`).
3. Click **Create Token** and copy the token immediately (format: `lt_...`). Only the prefix and SHA-256 hash are stored in the database; the plaintext token is never shown again.

### Token REST Endpoints (Web Session Only)

| Method & Path | Description |
| --- | --- |
| `GET /api/auth/tokens` | List active API tokens for the current user (never returns plaintext or hash). |
| `POST /api/auth/tokens` | Create a token (`{ "name": "string", "expires_in_days": number \| null }`). Max 20 active tokens per user. |
| `DELETE /api/auth/tokens/:id` | Revoke a token immediately. |

> **Security boundaries**: An API token cannot change your password or create/list/revoke API tokens. Requests authenticated with a token follow the owning user's exact system role and project membership (`owner` / `member` / `viewer`).

## Client Configuration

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

### Protocol Notes

- Transport: stateless **Streamable HTTP** (JSON-RPC 2.0 over `POST /api/mcp`).
- `GET /api/mcp` and `DELETE /api/mcp` return `405 Method Not Allowed`.
- Supported methods: `initialize`, `notifications/initialized` (`202 Accepted`), `ping`, `tools/list`, `tools/call`, and JSON-RPC batch arrays.
- Supported protocol versions: `2025-11-25`, `2025-06-18`, `2025-03-26` (default), `2024-11-05`.
- Localization: pass `Accept-Language: en` or `Accept-Language: zh-CN` (defaults to `zh`).
- Errors: validation/permission errors during `tools/call` return HTTP `200` with `{ "isError": true, "content": [{ "type": "text", "text": "..." }] }`. Unknown tools return JSON-RPC error `-32602`.

## Quick Smoke Test (`curl`)

```bash
curl -sS -X POST https://your-litelane-domain.example/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer lt_your_token_here" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }'
```

## Available Tools (17)

### Workspace & Members

| Tool | Required Args | Optional Args | Description |
| --- | --- | --- | --- |
| `get_dashboard` | — | — | Returns `counts`, `assigned_to_me`, `pending_verify_bugs`, `reported_by_me`, and `recent_activities`. |
| `list_users` | — | — | List active team members (for resolving `assignee_id` / `user_id`). |

### Projects

| Tool | Required Args | Optional Args | Description |
| --- | --- | --- | --- |
| `list_projects` | — | — | List accessible projects with open counts and active sprint name. |
| `get_project` | `project_id` | — | Get project details, member list, and item counts. |
| `create_project` | `key`, `name` | `description` | Create a project (requires `admin` or `project_admin`). `key`: 2–12 uppercase letters/digits starting with a letter. |
| `update_project` | `project_id` | `name`, `description`, `status` (`active`/`archived`), `tests_enabled` | Update project settings (requires `owner` or `admin`). |

### Sprints

| Tool | Required Args | Optional Args | Description |
| --- | --- | --- | --- |
| `list_sprints` | `project_id` | — | List project sprints with progress and hour rollups. |
| `create_sprint` | `project_id`, `name` | `goal`, `start_date`, `end_date`, `status` (`planned`/`active`) | Create a sprint (`YYYY-MM-DD` dates). |
| `update_sprint` | `sprint_id` | `name`, `goal`, `start_date`, `end_date`, `status` (`planned`/`active`/`closed`), `unfinished_action` (`backlog`/`move`), `target_sprint_id` | Update a sprint, or close it with rollover for unfinished non-bug items. |
| `get_sprint_burndown` | `sprint_id` | — | Get daily burndown series for remaining items and hours. |

### Work Items (Stories / Tasks / Bugs)

| Tool | Required Args | Optional Args | Description |
| --- | --- | --- | --- |
| `list_items` | `project_id` | `kind`, `status`, `sprint_id`, `module_id`, `label_id`, `assignee_id`, `reporter_id`, `parent_id`, `priority`, `q`, `sort`, `limit` (1–200), `offset` | Query work items. Supports `status="open"`/`"closed_all"`, `sprint_id="backlog"`, `module_id="none"`, `assignee_id="unassigned"`, and item code search (e.g. `12`, `#12`, `PRJ-12`). |
| `get_item` | `item_id` | — | Get full item details, child items, comments, work logs, attachments, and activity log. |
| `create_item` | `project_id`, `kind`, `title` | `description`, `status`, `priority` (`p0`–`p3`), `severity` (bugs), `parent_id`, `sprint_id`, `sprint_ids`, `module_id`, `case_id`, `label_ids`, `assignee_id`, `estimate_hours`, `remaining_hours`, `start_date` (non-bugs), `due_date` | Create a `story`, `task`, or `bug`. Bugs cannot set sprints directly; link via `parent_id`. |
| `update_item` | `item_id` | `title`, `description`, `status`, `kanban_column` (`todo`/`in_progress`/`review`/`done`), `priority`, `severity`, `resolution`, `parent_id`, `sprint_id`, `sprint_ids`, `module_id`, `case_id`, `label_ids`, `assignee_id`, `estimate_hours`, `remaining_hours`, `start_date`, `due_date`, `sort_order` | Update fields, transition status, or move across Kanban columns. Enforces bug verification and resolved read-only locks. |
| `batch_update_items` | `project_id`, `item_ids` (1–100) | `status`, `priority`, `assignee_id`, `module_id`, `add_label_ids`, `remove_label_ids`, `add_sprint_id`, `remove_sprint_id` | Batch update items; returns `{ updated_count, updated_ids, skipped }`. |

### Comments & Work Logs

| Tool | Required Args | Optional Args | Description |
| --- | --- | --- | --- |
| `add_comment` | `item_id`, `body` | — | Add a Markdown comment (supports `@username` mentions and triggers notifications/webhooks). |
| `log_work` | `item_id`, `spent_hours` | `remaining_hours`, `work_date`, `note` | Log spent hours (`0 < spent_hours <= 1000`) and update remaining hours. |

## Excluded Operations (By Design)

For safety, the MCP endpoint intentionally does **not** expose:

- Any delete operation (projects, sprints, work items, comments, work logs, attachments).
- Member/user/role administration.
- Webhook, storage backend, or migration administration.
- File attachment uploads or deletions.
