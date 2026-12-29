// Lightweight bilingual (ZH/EN) helpers for Litelane API error messages.

export type Lang = "zh" | "en";

export const LANG_COOKIE = "litelane_lang";

export function matchLangTag(tag: string | null | undefined): Lang | null {
  if (!tag) return null;
  const norm = tag.trim().toLowerCase().replace(/_/g, "-");
  if (!norm || norm === "*") return null;
  const primary = norm.split("-")[0];
  if (primary === "zh") return "zh";
  if (primary === "en") return "en";
  return null;
}

export function readLangCookie(cookieHeader: string | null): Lang | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== LANG_COOKIE) continue;
    const v = part.slice(idx + 1).trim();
    if (v === "en" || v === "zh") return v;
  }
  return null;
}

export function parseAcceptLanguage(header: string | null): Lang {
  if (!header) return "zh";
  const entries = header
    .split(",")
    .map((raw, idx) => {
      const parts = raw.trim().split(";");
      const tag = parts[0]?.trim() ?? "";
      let q = 1;
      for (let i = 1; i < parts.length; i++) {
        const kv = parts[i].trim().split("=");
        if (kv[0]?.trim().toLowerCase() === "q") {
          const parsed = Number(kv[1]);
          q = Number.isFinite(parsed) ? parsed : 0;
        }
      }
      return { tag, q, idx };
    })
    .filter((e) => e.tag && e.q > 0)
    .sort((a, b) => b.q - a.q || a.idx - b.idx);

  for (const entry of entries) {
    const matched = matchLangTag(entry.tag);
    if (matched) return matched;
  }
  return "en";
}

/** Resolve effective language: Cookie > Accept-Language > "zh". */
export function detectRequestLang(req: Request): Lang {
  return readLangCookie(req.headers.get("Cookie")) ?? parseAcceptLanguage(req.headers.get("Accept-Language"));
}

const ERROR_ZH_TO_EN: Record<string, string> = {
  "服务器内部错误": "Internal server error",
  "请求体不是有效的 JSON": "Request body is not valid JSON",
  "请求过于频繁，请一分钟后再试": "Too many requests, please try again in a minute",
  "请先登录": "Please sign in first",
  "登录状态已失效，请重新登录": "Session expired, please sign in again",
  "账号已被禁用": "This account has been disabled",
  "当前服务器已关闭公开注册": "Public registration is disabled on this server",
  "用户名需为 2-32 位字母、数字、点、下划线或短横线，且以字母或数字开头":
    "Username must be 2-32 characters (letters, digits, ., _, -) starting with a letter or digit",
  "密码长度需在 6-128 个字符之间": "Password must be 6-128 characters long",
  "新密码长度需在 6-128 个字符之间": "New password must be 6-128 characters long",
  "原密码错误": "Current password is incorrect",
  "该用户名已被注册": "Username is already taken",
  "请输入用户名和密码": "Please enter username and password",
  "用户名或密码错误": "Invalid username or password",
  "仅系统管理员可执行此操作": "Only system administrators can perform this action",
  "无效的系统角色": "Invalid system role",
  "不能禁用当前登录的管理员账号": "Cannot disable your own administrator account",
  "不能取消自己的管理员权限": "Cannot remove your own administrator role",
  "用户不存在": "User not found",
  "项目不存在": "Project not found",
  "无权访问该项目": "You do not have access to this project",
  "仅项目管理员或系统管理员可新建项目": "Only project administrators or system administrators can create projects",
  "仅项目负责人或系统管理员可执行此操作": "Only project owners or system administrators can perform this action",
  "只读成员无法修改项目内容": "Viewers cannot modify project data",
  "项目名称不能为空（最多 80 字）": "Project name is required (max 80 chars)",
  "项目标识需为 2-12 位大写字母或数字，且以字母开头": "Project key must be 2-12 uppercase letters/digits starting with a letter",
  "该项目标识已被占用": "Project key is already in use",
  "无效的项目角色": "Invalid project role",
  "无法移除项目最后一位负责人": "Cannot remove the last project owner",
  "迭代不存在": "Sprint not found",
  "迭代名称不能为空（最多 80 字）": "Sprint name is required (max 80 chars)",
  "日期格式需为 YYYY-MM-DD": "Date must be in YYYY-MM-DD format",
  "结束日期不能早于开始日期": "End date cannot be earlier than start date",
  "预计截止日期不能早于预计开始日期": "Due date cannot be earlier than planned start date",
  "该迭代已关闭": "Sprint is already closed",
  "目标迭代不存在或已关闭": "Target sprint does not exist or is closed",
  "工作项不存在": "Work item not found",
  "无效的工作项类型": "Invalid work item kind",
  "标题不能为空（最多 200 字）": "Title is required (max 200 chars)",
  "无效的状态值": "Invalid status for this work item kind",
  "无效的优先级": "Invalid priority",
  "无效的严重程度": "Invalid severity",
  "无效的解决结果": "Invalid resolution",
  "预计工时必须为非负数字": "Estimated hours must be a non-negative number",
  "关联的父级需求不存在或不属于当前项目": "Parent story not found in this project",
  "需求不支持关联父级工作项": "Stories cannot have a parent item",
  "不能将工作项自身设为父项": "An item cannot be its own parent",
  "关联的父级工作项不存在或不属于当前项目": "Parent work item not found in this project",
  "任务仅支持关联需求": "Tasks can only link to a story",
  "缺陷仅支持关联需求或任务": "Bugs can only link to a story or task",
  "仅当前复查人、项目负责人或系统管理员可验证关闭缺陷":
    "Only the assigned verifier, project owner, or system administrator can verify and close this bug",
  "该缺陷待复查中，仅当前复查人、项目负责人或系统管理员可验证关闭或重新激活":
    "Only the assigned verifier, project owner, or system administrator can close or reopen a resolved bug",
  "已解决的缺陷处于待复查只读状态，请先重新激活后再编辑": "Resolved bugs are read-only while awaiting verification; reopen first to edit",
  "已解决的缺陷仅项目负责人或系统管理员可转派复查人": "Only project owners or system administrators can reassign the verifier of a resolved bug",
  "所属迭代不存在或不属于当前项目": "Sprint not found in this project",
  "所属迭代列表格式无效": "Invalid sprint IDs list",
  "缺陷不支持直接设置迭代，其所属迭代由关联的需求或任务决定":
    "Bugs cannot be assigned to sprints directly; their sprints follow their linked story or task",
  "指派人不是该项目成员": "Assignee is not a member of this project",
  "评论内容不能为空": "Comment body cannot be empty",
  "评论不存在": "Comment not found",
  "无权修改或删除该评论": "No permission to edit or delete this comment",
  "请选择要上传的文件": "Please select a file to upload",
  "附件超过单文件大小上限": "Attachment exceeds the single-file size limit",
  "附件存储空间已满，请联系管理员清理": "Attachment storage quota exceeded, please contact an administrator",
  "附件不存在": "Attachment not found",
  "无权删除该附件": "No permission to delete this attachment",
  "不支持的存储后端配置": "Storage backend is not configured",
  "S3 Endpoint 必须是合法的 http/https 地址": "S3 Endpoint must be a valid http/https URL",
  "Bucket 名称不能为空": "Bucket name is required",
  "Access Key ID 不能为空": "Access Key ID is required",
  "首次创建 S3 配置时必须填写 Secret Access Key": "Secret Access Key is required when creating a new S3 profile",
  "请填写 Secret Access Key": "Secret Access Key is required",
  "不能删除当前正在使用的存储后端": "Cannot delete the currently active storage backend",
  "请指定目标后端 backend_id": "Please specify the target backend_id",
  "请指定源存储后端": "Please specify the source storage backend",
  "请指定目标存储后端": "Please specify the target storage backend",
  "源后端与目标后端不能相同": "Source and target backends must be different",
  "请指定要标为已读的通知": "Please specify a notification to mark as read",
  "Webhook 不存在": "Webhook not found",
  "Webhook 名称不能为空（最多 60 字）": "Webhook name is required (max 60 chars)",
  "Webhook 地址格式无效": "Invalid webhook URL",
  "Webhook 地址仅支持 HTTPS 协议": "Webhook URL must use HTTPS",
  "Webhook 地址不支持自定义端口": "Webhook URL does not allow custom ports",
  "Webhook 地址不允许指向本地或内网地址": "Webhook URL cannot target localhost or private networks",
  "无效的 Webhook 平台类型": "Invalid webhook provider",
  "无效的订阅事件列表": "Invalid subscribed events list",
  "请至少选择一个订阅事件": "Please select at least one event",
  "单个项目最多配置 10 个 Webhook": "A project can have at most 10 webhooks",
  "全局最多配置 10 个 Webhook": "At most 10 global webhooks can be configured",
  "手机号格式无效": "Invalid phone number format",
  "IM 成员 ID 格式无效": "Invalid IM user ID format",
  "模块不存在": "Module not found",
  "模块名称不能为空（最多 40 字）": "Module name is required (max 40 chars)",
  "该模块名称已存在": "Module name already exists",
  "单个项目最多创建 100 个模块": "A project can have at most 100 modules",
  "所属模块不存在或不属于当前项目": "Module not found in this project",
  "标签不存在": "Label not found",
  "标签名称不能为空（最多 32 字）": "Label name is required (max 32 chars)",
  "该标签名称已存在": "Label name already exists",
  "标签颜色格式无效": "Invalid label color format",
  "标签列表格式无效": "Invalid labels list",
  "单个项目最多创建 100 个标签": "A project can have at most 100 labels",
  "部分标签不存在或不属于当前项目": "One or more labels not found in this project",
  "请先选择要批量操作的工作项": "Please select at least one work item",
  "单次批量操作最多支持 100 条工作项": "Batch update supports at most 100 items at once",
  "剩余工时必须为非负数字": "Remaining hours must be a non-negative number",
  "本次耗时必须大于 0（最多 1000 小时）": "Spent hours must be greater than 0 (max 1000h)",
  "工时记录不存在": "Work log not found",
  "无权删除该工时记录": "No permission to delete this work log",
  "测试用例不存在": "Test case not found",
  "用例标题不能为空（最多 200 字）": "Test case title is required (max 200 chars)",
  "关联的需求不存在或不属于当前项目": "Linked story not found in this project",
  "关联的测试用例不存在或不属于当前项目": "Linked test case not found in this project",
  "请先选择要加入测试的用例": "Please select at least one test case",
  "无效的测试执行状态": "Invalid test run status",
  "测试执行记录不存在": "Test run record not found",
  "提测单不存在": "Test submission not found",
  "提测标题不能为空（最多 120 字）": "Submission title is required (max 120 chars)",
  "请至少选择一个需求或任务进行提测": "Select at least one story or task to submit",
  "所选需求或任务不存在": "Selected stories or tasks not found",
  "测试负责人不是该项目成员": "Test assignee is not a member of this project",
  "无效的提测单状态": "Invalid submission status",
  "API Token 无效或已失效": "Invalid or expired API token",
  "API Token 不存在": "API token not found",
  "请使用网页登录会话执行此操作，API Token 暂不支持": "This action requires a web login session and is not allowed with an API token",
  "Token 名称不能为空（最多 64 字）": "Token name is required (max 64 chars)",
  "有效期需为 1-3650 天的整数（或留空表示长期有效）": "Expiration must be an integer between 1 and 3650 days (or empty for no expiry)",
  "最多只能同时保留 20 个有效 API Token": "You can keep at most 20 active API tokens at a time",
  "该项目标识已被回收站中的项目占用，请先恢复或彻底删除":
    "Project key is reserved by a project in the trash; restore or permanently delete it first",
  "回收站中不存在该项目": "Project not found in trash",
  "回收站中不存在该工作项": "Work item not found in trash",
  "回收站中不存在该迭代": "Sprint not found in trash",
  "回收站中不存在该测试用例": "Test case not found in trash",
  "回收站中不存在该提测单": "Test submission not found in trash",
  "回收站保留天数需为 1-365 的整数": "Trash retention days must be an integer between 1 and 365",
  "仅项目负责人、系统管理员、删除人或创建人可执行此操作":
    "Only project owners, system administrators, the deleter, or the reporter can perform this action",
};

export function localizeErrorMessage(message: string, lang: Lang): string {
  if (lang === "zh") return message;
  const exact = ERROR_ZH_TO_EN[message];
  if (exact) return exact;
  let m = message.match(/^未知路由 (.+)$/);
  if (m) return `Unknown route ${m[1]}`;
  m = message.match(/^缺少必填参数: (.+)$/);
  if (m) return `Missing required parameter: ${m[1]}`;
  m = message.match(/^S3 连通性测试失败：(.+)$/);
  if (m) return `S3 connectivity test failed: ${m[1]}`;
  m = message.match(/^连通性测试失败：(.+)$/);
  if (m) return `Connectivity test failed: ${m[1]}`;
  m = message.match(/^存储后端 (.+) 当前不可用（请检查 Worker 绑定或 S3 配置）$/);
  if (m) return `Storage backend ${m[1]} is unavailable (check Worker bindings or S3 config)`;
  m = message.match(/^源存储后端 (.+) 当前不可用$/);
  if (m) return `Source storage backend ${m[1]} is unavailable`;
  m = message.match(/^目标存储后端 (.+) 当前不可用$/);
  if (m) return `Target storage backend ${m[1]} is unavailable`;
  return message;
}
