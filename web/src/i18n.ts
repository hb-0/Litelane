import type { Lang } from "./types";

const LANG_KEY = "litelane_lang";

export function getInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {}
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function persistLang(lang: Lang) {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {}
  document.cookie = `litelane_lang=${lang}; Path=/; SameSite=Lax; Max-Age=31536000`;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
}

const DICT = {
  // Brand & Auth
  appName: { zh: "Litelane 项目管理", en: "Litelane" },
  appTagline: { zh: "轻量级研发项目管理（迭代 · 需求 · 任务 · Bug · 看板）", en: "Lightweight R&D Project Management" },
  initAdminTitle: { zh: "初始化首个管理员账号", en: "Initialize Administrator Account" },
  initAdminHint: { zh: "首次部署 Litelane，请创建系统管理员账号以开始使用。", en: "First-time setup: create the initial system administrator account." },
  signIn: { zh: "登录", en: "Sign In" },
  signUp: { zh: "注册账号", en: "Sign Up" },
  signOut: { zh: "退出登录", en: "Sign Out" },
  createAdmin: { zh: "创建管理员并进入", en: "Create Admin & Continue" },
  username: { zh: "用户名", en: "Username" },
  displayName: { zh: "姓名 / 昵称", en: "Display Name" },
  email: { zh: "邮箱（可选）", en: "Email (optional)" },
  phone: { zh: "手机号（可选）", en: "Phone (optional)" },
  phoneHint: { zh: "用于企业微信 / 钉钉群机器人精准 @ 提醒（群免打扰也能弹窗）", en: "Used for native @mentions in WeCom / DingTalk chat webhooks" },
  imUserId: { zh: "IM 成员 ID（可选）", en: "IM User ID (optional)" },
  imUserIdHint: { zh: "飞书填 open_id（如 ou_xxx）；企微 / 钉钉 / Slack 也可填成员账号 ID", en: "Feishu open_id (e.g. ou_xxx), or WeCom / DingTalk / Slack user ID" },
  imContact: { zh: "群提醒绑定", en: "IM Mention" },
  profile: { zh: "个人资料", en: "Profile" },
  profileSaved: { zh: "个人资料已更新", en: "Profile updated" },
  editUser: { zh: "编辑成员", en: "Edit Member" },
  password: { zh: "密码", en: "Password" },
  oldPassword: { zh: "原密码", en: "Current Password" },
  newPassword: { zh: "新密码（至少 6 位）", en: "New Password (min 6 chars)" },
  changePassword: { zh: "修改密码", en: "Change Password" },
  passwordChanged: { zh: "密码已更新", en: "Password updated" },
  switchToRegister: { zh: "没有账号？去注册", en: "Need an account? Sign up" },
  switchToLogin: { zh: "已有账号？去登录", en: "Have an account? Sign in" },

  // Navigation
  dashboard: { zh: "我的地盘", en: "My Workspace" },
  projects: { zh: "项目列表", en: "Projects" },
  newProject: { zh: "新建项目", en: "New Project" },
  systemSettings: { zh: "系统设置", en: "System Settings" },
  memberAdmin: { zh: "成员管理", en: "Members" },
  storageAdmin: { zh: "存储管理", en: "Storage" },
  webhookAdmin: { zh: "全局 Webhook", en: "Global Webhooks" },
  themeLight: { zh: "亮色", en: "Light" },
  themeDark: { zh: "暗色", en: "Dark" },

  // Dashboard
  myOpenBugs: { zh: "待我修复的 Bug", en: "My Open Bugs" },
  myPendingVerifyBugs: { zh: "待我复查的 Bug", en: "Bugs to Verify" },
  myOpenTasks: { zh: "待我完成的任务", en: "My Open Tasks" },
  myOpenStories: { zh: "我负责的需求", en: "My Open Stories" },
  myTotalOpen: { zh: "全部未完成", en: "Total Open" },
  assignedToMe: { zh: "指派给我的工作项", en: "Assigned to Me" },
  pendingVerifyList: { zh: "待我复查的缺陷", en: "Resolved Bugs Awaiting Verification" },
  reportedByMe: { zh: "我创建的", en: "Reported by Me" },
  recentActivity: { zh: "近期动态", en: "Recent Activity" },
  noItems: { zh: "暂无记录", en: "No items yet" },
  noProjects: { zh: "还没有项目，点击左侧“新建项目”开始吧。", en: "No projects yet. Click 'New Project' to get started." },
  noProjectsMember: { zh: "暂未加入任何项目，请联系项目管理员或系统管理员添加。", en: "No projects yet. Ask a project administrator or system administrator to add you." },

  // Project Tabs & Actions
  stories: { zh: "需求", en: "Stories" },
  sprints: { zh: "迭代", en: "Sprints" },
  tasks: { zh: "任务", en: "Tasks" },
  bugs: { zh: "缺陷", en: "Bugs" },
  kanban: { zh: "看板", en: "Kanban" },
  projectSettings: { zh: "项目设置", en: "Project Settings" },
  newItem: { zh: "新建工作项", en: "New Item" },
  newStory: { zh: "提需求", en: "New Story" },
  newTask: { zh: "建任务", en: "New Task" },
  newBug: { zh: "提 Bug", en: "Report Bug" },
  projectKey: { zh: "项目标识", en: "Project Key" },
  projectKeyHint: { zh: "2-12 位大写字母/数字，例如 APP、PAY", en: "2-12 uppercase letters/digits, e.g. APP, PAY" },
  projectName: { zh: "项目名称", en: "Project Name" },
  description: { zh: "描述", en: "Description" },
  projectStatus: { zh: "项目状态", en: "Project Status" },
  archived: { zh: "已归档", en: "Archived" },
  active: { zh: "进行中", en: "Active" },
  members: { zh: "项目成员", en: "Members" },
  addMember: { zh: "添加成员", en: "Add Member" },
  remove: { zh: "移除", en: "Remove" },
  dangerZone: { zh: "危险操作", en: "Danger Zone" },
  deleteProject: { zh: "删除项目", en: "Delete Project" },
  deleteProjectHint: {
    zh: "删除后将永久清空该项目下所有需求、迭代、任务、缺陷、评论及附件，无法恢复。",
    en: "Permanently deletes this project and all of its stories, sprints, tasks, bugs, comments, and attachments. This cannot be undone.",
  },
  deleteProjectConfirmLabel: { zh: "请输入项目标识以确认删除：", en: "Type the project key to confirm deletion:" },
  projectDeleted: { zh: "项目已删除", en: "Project deleted" },

  // Roles
  role_admin: { zh: "系统管理员", en: "Admin" },
  role_project_admin: { zh: "项目管理员", en: "Project Admin" },
  role_member: { zh: "成员", en: "Member" },
  role_owner: { zh: "项目负责人", en: "Owner" },
  role_viewer: { zh: "只读成员", en: "Viewer" },

  // Work Item Kinds
  kind_story: { zh: "需求", en: "Story" },
  kind_task: { zh: "任务", en: "Task" },
  kind_bug: { zh: "Bug", en: "Bug" },

  // Statuses
  status_draft: { zh: "草稿", en: "Draft" },
  status_active: { zh: "待处理", en: "Active" },
  status_todo: { zh: "未开始", en: "To Do" },
  status_in_progress: { zh: "进行中", en: "In Progress" },
  status_in_review: { zh: "待验收", en: "In Review" },
  status_resolved: { zh: "已解决", en: "Resolved" },
  status_done: { zh: "已完成", en: "Done" },
  status_closed: { zh: "已关闭", en: "Closed" },
  status_open: { zh: "所有未关闭", en: "All Open" },
  status_closed_all: { zh: "已完成/关闭", en: "Done / Closed" },

  // Priorities
  priority_p0: { zh: "P0 紧急", en: "P0 Urgent" },
  priority_p1: { zh: "P1 高", en: "P1 High" },
  priority_p2: { zh: "P2 中", en: "P2 Medium" },
  priority_p3: { zh: "P3 低", en: "P3 Low" },

  // Severities
  severity_blocker: { zh: "致命", en: "Blocker" },
  severity_critical: { zh: "严重", en: "Critical" },
  severity_normal: { zh: "一般", en: "Normal" },
  severity_minor: { zh: "轻微", en: "Minor" },

  // Resolutions
  resolution_fixed: { zh: "已修复", en: "Fixed" },
  resolution_by_design: { zh: "设计如此", en: "By Design" },
  resolution_duplicate: { zh: "重复问题", en: "Duplicate" },
  resolution_wontfix: { zh: "不予解决", en: "Won't Fix" },
  resolution_external: { zh: "外部原因", en: "External" },
  resolution_cannot_repro: { zh: "无法复现", en: "Cannot Reproduce" },

  // Sprint Statuses & UI
  sprint_planned: { zh: "计划中", en: "Planned" },
  sprint_active: { zh: "进行中", en: "Active" },
  sprint_closed: { zh: "已结束", en: "Closed" },
  newSprint: { zh: "新建迭代", en: "New Sprint" },
  sprintName: { zh: "迭代名称", en: "Sprint Name" },
  sprintGoal: { zh: "迭代目标", en: "Sprint Goal" },
  startDate: { zh: "开始日期", en: "Start Date" },
  endDate: { zh: "结束日期", en: "End Date" },
  startSprint: { zh: "开始迭代", en: "Start Sprint" },
  closeSprint: { zh: "结束迭代", en: "Close Sprint" },
  closeSprintTitle: { zh: "结束迭代处理未完成工作项", en: "Close Sprint & Handle Unfinished Items" },
  moveToBacklog: {
    zh: "从本迭代移出未完成项（无其他迭代时退回待办池）",
    en: "Remove unfinished items from this sprint (return to Backlog if in no other sprint)",
  },
  moveToSprint: {
    zh: "顺延到其他未关闭迭代（保留本迭代历史记录）",
    en: "Roll over unfinished items to another open sprint (keep history here)",
  },
  selectSprintsPlaceholder: { zh: "待办池（点击选择迭代，可多选）", en: "Backlog (select one or more sprints)" },
  bugSprintInheritedHint: { zh: "由关联的需求或任务自动继承", en: "Inherited from linked Story or Task" },
  noSprints: { zh: "暂无迭代", en: "No sprints yet" },
  viewBoard: { zh: "查看看板", en: "Open Board" },
  backlog: { zh: "待办池 (Backlog)", en: "Backlog" },

  // Kanban columns
  col_todo: { zh: "待办 / 待处理", en: "To Do" },
  col_in_progress: { zh: "进行中", en: "In Progress" },
  col_review: { zh: "待验收 / 待验证", en: "Review / Verify" },
  col_done: { zh: "已完成 / 已关闭", en: "Done / Closed" },
  dragHint: { zh: "拖拽卡片跨列即可流转状态", en: "Drag cards across columns to update status" },

  // Gantt
  viewList: { zh: "列表", en: "List" },
  viewGantt: { zh: "甘特图", en: "Gantt" },
  viewStats: { zh: "统计", en: "Stats" },

  // Bug Stats
  bugStatsTotal: { zh: "缺陷总数", en: "Total Bugs" },
  bugStatsOpen: { zh: "当前未关闭", en: "Open Bugs" },
  bugStatsActiveFix: { zh: "待修复", en: "To Fix" },
  bugStatsPendingVerify: { zh: "待复查", en: "To Verify" },
  bugStatsClosed: { zh: "已关闭", en: "Closed" },
  bugStatsCloseRate: { zh: "关闭率", en: "Close Rate" },
  bugStatsHighSev: { zh: "致命/严重未关", en: "Blocker/Critical Open" },
  bugStatsByMember: { zh: "成员缺陷统计", en: "Bugs by Member" },
  bugStatsTabAssignee: { zh: "按处理人", en: "By Assignee" },
  bugStatsTabReporter: { zh: "按提单人", en: "By Reporter" },
  bugStatsClickHint: { zh: "点击成员行可快速跳转到对应缺陷列表", en: "Click a member row to filter bugs in list view" },
  bugStatsCurrentLoad: { zh: "当前未关闭占比", en: "Open Share" },
  bugStatsByStatus: { zh: "按状态分布", en: "By Status" },
  bugStatsBySeverity: { zh: "按严重程度分布", en: "By Severity" },
  bugStatsByPriority: { zh: "按优先级分布", en: "By Priority" },
  bugStatsByResolution: { zh: "按解决结果分布", en: "By Resolution" },
  bugStatsOpenOfTotal: { zh: "未关闭 / 总计", en: "Open / Total" },
  bugStatsMember: { zh: "成员", en: "Member" },
  bugStatsReportedTotal: { zh: "累计提交", en: "Reported" },
  ganttScaleDay: { zh: "按日", en: "Day" },
  ganttScaleWeek: { zh: "按周", en: "Week" },
  ganttToday: { zh: "今天", en: "Today" },
  ganttUnscheduled: { zh: "未排期", en: "Unscheduled" },
  ganttSetScheduleHint: { zh: "未排期（点击设置日期）", en: "Unscheduled (click to set dates)" },
  ganttOverdue: { zh: "已逾期", en: "Overdue" },
  ganttDragHint: { zh: "拖动条身平移排期，拖动两端调整起止日期", en: "Drag bar to move, drag edges to resize dates" },
  ganttScheduleUpdated: { zh: "排期已更新", en: "Schedule updated" },
  ganttDaysUnit: { zh: "天", en: "d" },

  // Filters & Columns
  searchPlaceholder: { zh: "搜索标题或编号（如 #12）...", en: "Search title or #seq..." },
  all: { zh: "全部", en: "All" },
  allTypes: { zh: "全部类型", en: "All Types" },
  allSprints: { zh: "全部迭代", en: "All Sprints" },
  allAssignees: { zh: "全部指派人", en: "All Assignees" },
  onlyAssignedToMe: { zh: "指派给我", en: "Assigned to Me" },
  allReporters: { zh: "全部创建人", en: "All Reporters" },
  onlyMyReported: { zh: "我创建的", en: "Reported by Me" },
  pendingMyVerify: { zh: "待我复查", en: "To Verify" },
  unassigned: { zh: "未指派", en: "Unassigned" },
  allStatuses: { zh: "全部状态", en: "All Statuses" },
  allPriorities: { zh: "全部优先级", en: "All Priorities" },

  // Item Fields & Drawer
  title: { zh: "标题", en: "Title" },
  type: { zh: "类型", en: "Type" },
  status: { zh: "状态", en: "Status" },
  priority: { zh: "优先级", en: "Priority" },
  severity: { zh: "严重程度", en: "Severity" },
  resolution: { zh: "解决结果", en: "Resolution" },
  assignee: { zh: "指派给", en: "Assignee" },
  reporter: { zh: "创建人", en: "Reporter" },
  sprint: { zh: "所属迭代", en: "Sprint" },
  parentStory: { zh: "关联需求", en: "Parent Story" },
  parentTask: { zh: "关联任务", en: "Parent Task" },
  parentStoryOrTask: { zh: "关联需求 / 任务", en: "Parent Story / Task" },
  searchParentPlaceholder: { zh: "输入编号（如 #12）或标题搜索...", en: "Search by #seq or title..." },
  selectParentPlaceholder: { zh: "点击搜索并选择...", en: "Click to search & select..." },
  searching: { zh: "搜索中...", en: "Searching..." },
  clearSelection: { zh: "清除关联", en: "Clear" },
  none: { zh: "无", en: "None" },
  estimateHours: { zh: "预计工时 (h)", en: "Estimate (h)" },
  plannedStartDate: { zh: "预计开始日期", en: "Start Date" },
  dueDate: { zh: "预计截止日期", en: "Due Date" },
  updatedAt: { zh: "更新时间", en: "Updated" },
  markdownHint: { zh: "支持 Markdown、@提及成员，可直接 Ctrl+V 粘贴截图上传", en: "Markdown & @mentions supported — paste screenshots with Ctrl+V" },
  uploading: { zh: "正在上传附件...", en: "Uploading..." },
  edit: { zh: "编辑", en: "Edit" },
  preview: { zh: "预览", en: "Preview" },
  save: { zh: "保存", en: "Save" },
  cancel: { zh: "取消", en: "Cancel" },
  create: { zh: "创建", en: "Create" },
  delete: { zh: "删除", en: "Delete" },
  confirmDelete: { zh: "确认删除？此操作不可撤销。", en: "Confirm delete? This cannot be undone." },
  subItems: { zh: "关联子项（任务 / Bug）", en: "Linked Tasks & Bugs" },
  linkedBugs: { zh: "关联缺陷（Bug）", en: "Linked Bugs" },
  attachments: { zh: "附件", en: "Attachments" },
  uploadFile: { zh: "上传附件", en: "Upload File" },
  comments: { zh: "评论", en: "Comments" },
  writeComment: { zh: "写评论（支持 Markdown、@提及成员与 Ctrl+V 粘贴截图）...", en: "Write a comment (Markdown, @mentions & Ctrl+V paste supported)..." },
  postComment: { zh: "发表评论", en: "Post Comment" },
  history: { zh: "操作历史", en: "Activity History" },
  resolveBug: { zh: "标记已解决", en: "Resolve" },
  resolveConfirmTitle: { zh: "标记缺陷已解决", en: "Resolve Bug" },
  assignVerifier: { zh: "指派复查人", en: "Assign Verifier" },
  resolveNotePlaceholder: { zh: "可选：填写解决说明或验证要点（将自动发布为评论）...", en: "Optional: resolution notes or verification tips (posted as comment)..." },
  confirmResolve: { zh: "确认已解决", en: "Confirm Resolve" },
  verifyClose: { zh: "验证关闭", en: "Verify & Close" },
  withdrawResolve: { zh: "撤回解决", en: "Withdraw Resolve" },
  reopen: { zh: "重新激活", en: "Reopen" },
  reopenConfirmTitle: { zh: "重新激活缺陷", en: "Reopen Bug" },
  assignFixer: { zh: "指派修复人", en: "Assign Fixer" },
  reopenReasonPlaceholder: { zh: "可选：说明未通过的原因或复现现象（将自动发布为评论）...", en: "Optional: reason for reopening (posted as comment)..." },
  confirmReopen: { zh: "确认重新激活", en: "Confirm Reopen" },
  awaitingVerifyTitle: { zh: "该缺陷已标记为解决，等待复查验收", en: "This bug is resolved and awaiting verification" },
  awaitingVerifyDesc: { zh: "请确认问题已修复后点击「验证关闭」，若仍存在问题请点「重新激活」。", en: "Verify the fix and click 'Verify & Close', or 'Reopen' if the issue persists." },
  awaitingVerifyReadonly: { zh: "当前等待复查人验收，缺陷内容已锁定为只读。", en: "Awaiting verification by the assigned verifier. Fields are read-only." },
  awaitingVerifyManagerHint: { zh: "作为项目负责人/管理员，你可执行兜底验证关闭或重新激活。", en: "As project owner/admin, you can override to verify & close or reopen." },
  verifierLabel: { zh: "复查人", en: "Verifier" },
  goVerify: { zh: "去复查", en: "Review" },
  actions: { zh: "操作", en: "Actions" },
  bugResolvedToast: { zh: "已标记解决并流转待复查", en: "Marked resolved and routed for verification" },
  bugVerifiedToast: { zh: "已验证关闭", en: "Verified and closed" },
  bugWithdrawnToast: { zh: "已撤回解决，恢复为进行中", en: "Resolution withdrawn; returned to In Progress" },
  bugReopenedToast: { zh: "已重新激活", en: "Bug reopened" },

  // Activities
  act_create: { zh: "创建了工作项", en: "created this item" },
  act_status: { zh: "变更了状态", en: "changed status" },
  act_assign: { zh: "变更了指派人", en: "updated assignee" },
  act_sprint: { zh: "调整了所属迭代", en: "changed sprint" },
  act_comment: { zh: "发表了评论", en: "commented" },
  act_attach: { zh: "上传了附件", en: "uploaded an attachment" },
  act_update: { zh: "更新了内容", en: "updated details" },

  // Admin & Storage
  createUser: { zh: "新增成员", en: "Add User" },
  storageMode: { zh: "附件存储模式", en: "Attachment Storage Backend" },
  storageR2: { zh: "Cloudflare R2（推荐完整版）", en: "Cloudflare R2 (Recommended)" },
  storageDo: { zh: "Durable Objects Blobs（免绑卡免费兜底版）", en: "Durable Objects Blobs (Free Cardless Fallback)" },
  storageUsed: { zh: "已用空间", en: "Used" },
  storageFiles: { zh: "附件数量", en: "Files" },
  singleFileLimit: { zh: "单文件上限", en: "Per-file limit" },
  disabled: { zh: "已禁用", en: "Disabled" },
  enabled: { zh: "正常", en: "Active" },
  disable: { zh: "禁用", en: "Disable" },
  enable: { zh: "启用", en: "Enable" },
  resetPassword: { zh: "重置密码", en: "Reset Password" },
  resetPasswordPrompt: { zh: "输入该成员的新密码（至少 6 位）：", en: "Enter new password (min 6 chars):" },

  // Notifications & Webhooks
  notifications: { zh: "通知", en: "Notifications" },
  unreadOnly: { zh: "仅未读", en: "Unread" },
  markAllRead: { zh: "全部已读", en: "Mark all read" },
  noNotifications: { zh: "暂无通知", en: "No notifications" },
  notif_assigned: { zh: "将工作项指派给了你", en: "assigned you to" },
  notif_bug_verify: { zh: "标记缺陷已解决，待你复查", en: "resolved bug for your verification" },
  notif_bug_reopen: { zh: "重新激活了缺陷", en: "reopened bug" },
  notif_mention: { zh: "提及了你", en: "mentioned you in" },
  notif_comment: { zh: "发表了新评论", en: "commented on" },
  webhooks: { zh: "群机器人 Webhook", en: "Chat Webhooks" },
  webhookDesc: {
    zh: "支持飞书、企业微信、钉钉、Slack 群机器人及通用 JSON 推送。",
    en: "Push project alerts to Feishu/Lark, WeCom, DingTalk, Slack, or generic JSON endpoints.",
  },
  globalWebhookDesc: {
    zh: "一次配置，对所有现有及新建项目自动生效（与项目专属 Webhook 同地址时会自动去重，不会重复推送）。",
    en: "Applies automatically to all existing and future projects (deduplicated automatically if a project also configures the same URL).",
  },
  projectWebhookGlobalHint: {
    zh: "当前已有全局 Webhook 对所有项目生效：",
    en: "Active global webhooks already covering this project:",
  },
  projectWebhookGlobalUnit: { zh: "个（若只需推到研发大群，此处无需重复配置）", en: "active (no need to reconfigure here if using the global group)" },
  addWebhook: { zh: "添加 Webhook", en: "Add Webhook" },
  noWebhooks: { zh: "尚未配置 Webhook", en: "No webhooks configured" },
  webhookName: { zh: "名称", en: "Name" },
  webhookUrl: { zh: "Webhook 地址（HTTPS）", en: "Webhook URL (HTTPS)" },
  webhookProvider: { zh: "平台类型", en: "Provider" },
  webhookSecret: { zh: "加签密钥（可选）", en: "Signing Secret (optional)" },
  webhookSecretKeepHint: { zh: "留空保持原密钥不变", en: "Leave blank to keep existing secret" },
  webhookEvents: { zh: "订阅事件", en: "Subscribed Events" },
  webhookTest: { zh: "发送测试", en: "Test" },
  webhookTesting: { zh: "发送中...", en: "Sending..." },
  webhookTestOk: { zh: "测试消息发送成功", en: "Test message sent" },
  webhookTestFail: { zh: "测试发送失败", en: "Test failed" },
  webhookLastOk: { zh: "最近推送正常", en: "Last delivery OK" },
  webhookLastErr: { zh: "最近推送失败", en: "Last delivery failed" },
  provider_auto: { zh: "自动识别（推荐）", en: "Auto-detect (Recommended)" },
  provider_feishu: { zh: "飞书 / Lark", en: "Feishu / Lark" },
  provider_wecom: { zh: "企业微信", en: "WeCom" },
  provider_dingtalk: { zh: "钉钉", en: "DingTalk" },
  provider_slack: { zh: "Slack", en: "Slack" },
  provider_generic: { zh: "通用 JSON", en: "Generic JSON" },
  ev_assigned: { zh: "指派工作项", en: "Assigned" },
  ev_bug_verify: { zh: "Bug 待复查", en: "Bug to Verify" },
  ev_bug_reopen: { zh: "Bug 重新激活", en: "Bug Reopened" },
  ev_mention: { zh: "@ 提及", en: "@Mention" },
  ev_comment: { zh: "新评论", en: "Comment" },
} as const;

export type DictKey = keyof typeof DICT;

export function t(lang: Lang, key: DictKey): string {
  return DICT[key][lang];
}

export function tDynamic(lang: Lang, prefix: string, value: string | null | undefined): string {
  if (!value) return "—";
  const k = `${prefix}_${value}` as DictKey;
  return k in DICT ? DICT[k][lang] : value;
}
