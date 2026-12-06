// 客诉案件页面的纯渲染层。所有业务变化通过 data-action 和 data-form 交给控制器处理。

const STAGES = [
	["D1", "团队建立"],
	["D2", "问题描述"],
	["D3", "临时围堵"],
	["D4", "根因分析"],
	["D5", "纠正措施"],
	["D6", "效果验证"],
	["D7", "预防再发"],
	["D8", "结案"],
];

const TAB_LABELS = {
	overview: "总览",
	evidence: "证据链",
	analysis: "调查分析",
	query: "数据查询",
	actions: "措施与闭环",
	reports: "报告",
};

const SEVERITY_LABELS = { critical: "严重", major: "主要", minor: "一般" };
const HYPOTHESIS_STATUS_LABELS = {
	pending: "待验证",
	supported: "有证据支持",
	confirmed: "已确认",
	rejected: "已排除",
};
const ACTION_STATUS_LABELS = { todo: "待开始", doing: "进行中", verify: "待验证", done: "已完成" };

const ICONS = {
	arrow: '<path d="m9 18 6-6-6-6"/>',
	arrowLeft: '<path d="m15 18-6-6 6-6"/>',
	activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
	alert: '<path d="M10.3 3.9 2.5 17.4A2 2 0 0 0 4.2 20h15.6a2 2 0 0 0 1.7-2.6L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/>',
	camera:
		'<path d="M4 8h3l1.6-2.2A1 1 0 0 1 9.4 5h5.2a1 1 0 0 1 .8.8L17 8h3v11H4Z"/><circle cx="12" cy="13" r="3.4"/>',
	chart: '<path d="M4 20V10m6 10V4m6 16v-7M2 20h20"/>',
	checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
	check: '<path d="m5 12 4 4L19 6"/>',
	chevronDown: '<path d="m6 9 6 6 6-6"/>',
	clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
	close: '<path d="m6 6 12 12M18 6 6 18"/>',
	compare:
		'<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/><path d="M7 12h10m-7-3-3 3 3 3m4-6 3 3-3 3"/>',
	copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
	download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"/>',
	external: '<path d="M14 4h6v6m-1-5-8 8M18 14v5H5V6h5"/>',
	file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
	fileCheck:
		'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6m-12 5 2 2 4-4"/>',
	image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
	link: '<path d="M10 13a5 5 0 0 0 7.1 0l3-3A5 5 0 0 0 13 2.9l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.1 0l-3 3A5 5 0 0 0 11 21.1l1.7-1.7"/>',
	mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
	more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
	refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6"/>',
	search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
	shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
	target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
	timeline: '<path d="M3 7h7m4 0h7M3 17h4m4 0h10"/><circle cx="12" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
	user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
	plus: '<path d="M12 5v14M5 12h14"/>',
	spark: '<path d="M9 2 7 9l-5 2 5 2 2 7 2-7 5-2-5-2-2-7zm10 11v6m-3-3h6"/>',
	upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
};

/** 把业务文本变成安全的 HTML 文本或属性值。 */
export function e(value) {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function icon(name, size = 16) {
	return `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

function text(value, fallback = "—") {
	const output = String(value ?? "").trim();
	return e(output || fallback);
}

function date(value, withTime = false) {
	const parsed = new Date(value || "");
	if (Number.isNaN(parsed.getTime())) return "—";
	return parsed.toLocaleString("zh-CN", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
		hour12: false,
	});
}

function statusTag(label, tone = "neutral") {
	return `<span class="status-tag status-${e(tone)}">${e(label)}</span>`;
}

function button(label, action, options = {}) {
	const classes = ["btn", options.primary ? "btn-primary" : "btn-quiet", options.danger ? "btn-danger" : ""]
		.filter(Boolean)
		.join(" ");
	const disabled = options.disabled ? " disabled" : "";
	const iconPart = options.icon ? icon(options.icon, 15) : "";
	const attributes = Object.entries(options.attrs || {})
		.map(([key, value]) => ` ${e(key)}="${e(value)}"`)
		.join("");
	return `<button type="${e(options.type || "button")}" class="${classes}" data-action="${e(action)}"${attributes}${disabled}>${iconPart}<span>${e(label)}</span></button>`;
}

function sectionTitle(title, action = "") {
	return `<div class="section"><h2>${e(title)}</h2>${action}</div>`;
}

function emptyState(title, detail = "") {
	return `<div class="empty"><strong>${e(title)}</strong>${detail ? `<span>${e(detail)}</span>` : ""}</div>`;
}

function formField(label, name, value, options = {}) {
	const type = options.type || "text";
	const required = options.required ? " required" : "";
	const placeholder = options.placeholder ? ` placeholder="${e(options.placeholder)}"` : "";
	if (type === "textarea") {
		return `<label class="field-input"><span>${e(label)}</span><textarea name="${e(name)}" rows="${options.rows || 3}"${required}${placeholder}>${e(value)}</textarea></label>`;
	}
	if (type === "select") {
		const optionsHtml = (options.options || [])
			.map(
				([optionValue, optionLabel]) =>
					`<option value="${e(optionValue)}"${String(value) === String(optionValue) ? " selected" : ""}>${e(optionLabel)}</option>`,
			)
			.join("");
		return `<label class="field-input"><span>${e(label)}</span><select name="${e(name)}"${required}>${optionsHtml}</select></label>`;
	}
	return `<label class="field-input"><span>${e(label)}</span><input type="${e(type)}" name="${e(name)}" value="${e(value)}"${required}${placeholder}></label>`;
}

function formShell(formName, contents, submitLabel, options = {}) {
	return `<form class="case-form ${options.className || ""}" data-form="${e(formName)}"><div class="form-grid">${contents}</div><div class="form-actions">${button("取消", options.cancelAction || "close-form")}${button(submitLabel, options.submitAction || "submit-form", { primary: true, icon: options.icon || "check", type: "submit" })}</div></form>`;
}

function tabNav(active) {
	return `<nav class="case-tabs tab-track" aria-label="案件页面"><div class="tab-list">${Object.entries(TAB_LABELS)
		.map(
			([key, label]) =>
				`<button type="button" class="case-tab tab-item ${key === active ? "selected tab-selected" : ""}" data-action="change-tab" data-tab="${key}" aria-current="${key === active ? "page" : "false"}">${e(label)}</button>`,
		)
		.join("")}</div></nav>`;
}

function stageStepper(current, closure = {}) {
	const currentIndex = STAGES.findIndex(([key]) => key === current);
	return `<div class="stage-pills" role="list" aria-label="8D 阶段">${STAGES.map(([key, label], index) => {
		const state = index < currentIndex ? "complete" : index === currentIndex ? "current" : "upcoming";
		const blocked =
			(key === "D7" && closure.validation !== true) ||
			(key === "D8" && !(closure.validation && closure.prevention && closure.reportIssued));
		const title = blocked ? `${key} ${label} · 请先完成前置闭环检查` : `${key} ${label}`;
		return `<button type="button" class="stage-pill stage-pill-${state}" data-action="set-stage" data-stage="${key}" title="${e(title)}" aria-label="${e(title)}"${blocked ? " disabled" : ""}><span class="stage-pill-code">${index < currentIndex ? icon("check", 10) : e(key)}</span>${index === currentIndex ? `<span class="stage-pill-label">${e(label)}</span>` : ""}</button>`;
	}).join("")}</div>`;
}

function caseHeader(record, activeTab, state) {
	const busy = Boolean(state?.busy);
	const reportAction = activeTab === "reports" ? "" : button("生成报告", "open-report-form", { icon: "file" });
	const chatParams = new URLSearchParams({ caseId: record.id, caseView: activeTab });
	// 证据链隐藏右栏后，把不良数量、不良率和实测状态并入案件副信息。
	const total = Number(record.quantityTotal);
	const quantity = Number(record.quantity);
	const hasQuantity = Number.isFinite(total) && total > 0 && Number.isFinite(quantity);
	const rate = record.defectRate || (hasQuantity ? `${((quantity / total) * 100).toFixed(1)}%` : "");
	const quantityPart = hasQuantity
		? `<span class="meta-dot">·</span>不良 ${quantity}/${total}${rate ? ` (${e(rate)})` : ""}`
		: "";
	const measuredPart = `<span class="meta-dot">·</span>实测：${text(record.measured, "待补充")}`;
	return `<header class="case-detail-head"><div class="case-title-row"><div class="case-title-block"><div class="case-title-line"><h1 class="case-title">${text(record.title || "未命名案件")}</h1><span class="severity-tag ${e(record.severity || "major")}">${e(SEVERITY_LABELS[record.severity] || "未分级")}</span></div><p class="case-meta-line">${record.number ? `案件 ${text(record.number)}<span class="meta-dot">·</span>` : ""}客户：${text(record.customer, "未填写")}<span class="meta-dot">·</span>料号：${text(record.part, "未填写")}${quantityPart}${measuredPart}</p></div><div class="case-controls"><a class="btn btn-quiet" href="/?${e(chatParams)}">就此案件提问</a>${reportAction}${button("编辑案件", "open-case-form", { icon: "file", primary: true, disabled: busy })}</div></div><div class="case-nav-row">${tabNav(activeTab)}${stageStepper(record.stage || "D1", record.closure || {})}</div></header>`;
}

// 根据真实缺失字段生成当前卡点；有缺口时给出直接操作入口。
function blockerInfo(record) {
	if (!record.measured) return { label: "实测数据待补充（规格与实测）", action: "立即补充实测" };
	if (!record.spec) return { label: "规格要求待补充（规格与实测）", action: "立即补充规格" };
	if (!record.description) return { label: "客诉描述待补充", action: "立即补充描述" };
	const pendingEvidence = (record.evidence || []).filter((item) => item.status === "pending");
	if (pendingEvidence.length)
		return { label: `证据待确认（${pendingEvidence.length} 条）`, action: "立即确认证据", tab: "evidence" };
	const pendingHypotheses = (record.hypotheses || []).filter(
		(item) => item.status === "pending" || item.status === "supported",
	);
	if (pendingHypotheses.length)
		return { label: `分析结论待确认（${pendingHypotheses.length} 条）`, action: "立即确认分析", tab: "analysis" };
	return null;
}

function blockerBar(record) {
	const blocker = blockerInfo(record);
	const stageLabel = `${record.stage || "D1"} ${stageNameOf(record.stage)}`;
	if (!blocker)
		return `<div class="case-blocker is-clear"><span class="blocker-icon">${icon("checkCircle", 16)}</span><p>当前无阻塞项<span class="blocker-stage">｜当前处于 ${e(stageLabel)}阶段</span></p></div>`;
	const actionHtml = blocker.tab
		? `<button type="button" class="btn btn-primary blocker-action" data-action="change-tab" data-tab="${e(blocker.tab)}">${e(blocker.action)}${icon("arrow", 14)}</button>`
		: `<button type="button" class="btn btn-primary blocker-action" data-action="open-case-form">${e(blocker.action)}${icon("arrow", 14)}</button>`;
	return `<div class="case-blocker"><span class="blocker-icon">${icon("alert", 16)}</span><p>当前卡点：<strong>${e(blocker.label)}</strong><span class="blocker-stage">｜当前处于 ${e(stageLabel)}阶段</span></p>${actionHtml}</div>`;
}

// 与页头进度保持同一套阶段名称，避免总览和页签显示不一致。
function stageNameOf(stage) {
	return STAGES.find(([key]) => key === stage)?.[1] || "处理中";
}

function actionTone(status) {
	if (status === "done") return "success";
	if (status === "doing") return "info";
	if (status === "verify") return "warning";
	return "neutral";
}

function currentActionsCard(actions) {
	const visible = actions.slice(0, 3);
	return `<section class="detail-card action-card"><header class="detail-card-head"><h2>当前措施 <span class="card-count">(${actions.length})</span></h2><button type="button" class="text-link" data-action="change-tab" data-tab="actions">查看全部措施 ${icon("arrow", 12)}</button></header>${
		visible.length
			? `<table class="compact-action-table"><thead><tr><th>措施</th><th>责任人</th><th>截止</th><th>状态</th></tr></thead><tbody>${visible
					.map(
						(item) =>
							`<tr><td><span class="action-title">${text(item.title)}</span></td><td>${item.owner ? text(item.owner) : '<span class="muted-value">未分配</span>'}</td><td>${item.due ? text(item.due) : '<span class="muted-value">未设置</span>'}</td><td>${statusTag(ACTION_STATUS_LABELS[item.status] || item.status || "待开始", actionTone(item.status))}</td></tr>`,
					)
					.join("")}</tbody></table>`
			: emptyState("尚未建立措施", "在“措施与闭环”中添加责任人、期限和验收依据")
	}</section>`;
}

// 8D 折叠摘要只展开当前阶段，其他阶段压缩为单行，避免纵向滚动。
function stageAccordion(record) {
	const notes = record.stageNotes || {};
	const closure = record.closure || {};
	const actions = record.actions || [];
	const currentStage = record.stage || "D1";
	const currentIndex = STAGES.findIndex(([key]) => key === currentStage);
	const statusFor = (keys) => {
		if (keys.includes(currentStage)) return "current";
		const indexes = keys.map((key) => STAGES.findIndex(([stage]) => stage === key));
		return indexes.every((index) => index < currentIndex) ? "complete" : "upcoming";
	};
	const following = actions.filter((item) => item.status !== "done");
	const groups = [
		{
			keys: ["D1", "D2", "D3"],
			label: "D1–D3 团队组建与围堵",
			brief: `组长${record.owner || "待定"}；${notes.containment || notes.d1 || "围堵记录待补充"}`,
			body: [notes.team, notes.containment, notes.riskScope].filter(Boolean).join("\n"),
		},
		{
			keys: ["D4"],
			label: "D4 根本原因",
			brief: notes.occurrenceCause || notes.d4 || "根本原因待补充",
			body: [
				notes.d4,
				notes.fiveWhyOccurrence && `发生 5Why：${notes.fiveWhyOccurrence}`,
				notes.fiveWhyEscape && `流出 5Why：${notes.fiveWhyEscape}`,
				notes.escapeCause,
			]
				.filter(Boolean)
				.join("\n"),
		},
		{
			keys: ["D5"],
			label: "D5 纠正措施",
			brief: notes.d5 || "纠正措施待补充",
			body: notes.d5 || "",
		},
		{
			keys: ["D6"],
			label: "D6 效果验证",
			brief: notes.d6 || "效果验证待补充",
			body: [
				notes.d6,
				following.length
					? `待跟进：${following.map((item) => `${item.title}（${item.owner || "未分配"}${item.due ? ` · ${item.due}` : ""}）`).join("；")}`
					: "",
			]
				.filter(Boolean)
				.join("\n"),
		},
		{
			keys: ["D7", "D8"],
			label: "D7–D8 预防再发与结案",
			brief: `${notes.d7 || "预防再发记录待补充"}${closure.status === "closed" ? "；已结案" : "；尚未结案"}`,
			body: [notes.d7, closure.note].filter(Boolean).join("\n"),
		},
	];
	return `<section class="detail-card stage-accordion"><header class="detail-card-head"><h2>8D 关键结论与进度</h2><span class="card-hint">${e(currentStage)} ${e(stageNameOf(currentStage))}</span></header>${groups
		.map((group) => {
			const status = statusFor(group.keys);
			const stateIcon =
				status === "complete"
					? `<span class="stage-state complete">${icon("check", 11)}</span>`
					: status === "current"
						? '<span class="stage-state current"></span>'
						: '<span class="stage-state upcoming"></span>';
			const label = group.keys.includes(currentStage) ? `${group.label}（当前进行中）` : group.label;
			return `<details class="stage-group"${status === "current" ? " open" : ""}><summary>${stateIcon}<span class="stage-group-label">${e(label)}</span><span class="stage-group-brief">${text(group.brief, "待补充")}</span>${icon("chevronDown", 14)}</summary><div class="stage-group-body">${text(group.body, "暂无详细记录")}</div></details>`;
		})
		.join("")}</section>`;
}

function overviewPanel(record, _state) {
	const actions = Array.isArray(record.actions) ? record.actions : [];
	return `<div class="case-overview">${blockerBar(record)}${currentActionsCard(actions)}${stageAccordion(record)}</div>`;
}

// 右侧属性栏固定展示核心指标、元数据和最近活动，跨页签保持案件上下文。
function caseRail(record, state) {
	const total = Number(record.quantityTotal);
	const quantity = Number(record.quantity);
	const hasRate = Number.isFinite(total) && total > 0 && Number.isFinite(quantity);
	// 原始报告已给出不良率时优先采用报告口径，避免与报告文本不一致。
	const rate = record.defectRate || (hasRate ? `${((quantity / total) * 100).toFixed(1)}%` : "");
	const activity = Array.isArray(record.activity) ? record.activity : [];
	const expanded = Boolean(state?.activityExpanded);
	const visibleActivity = expanded ? activity.slice(0, 20) : activity.slice(0, 3);
	const closed = record.closure?.validation;
	const quantityMarkup = record.quantityTotal
		? `${text(record.quantity, "—")}<small> / ${text(record.quantityTotal, "—")}</small>`
		: text(record.quantity, "待补充");
	return `<aside class="case-rail"><section class="detail-card rail-card"><div class="rail-metrics"><div class="rail-quantity"><span>不良数量</span><strong>${quantityMarkup}</strong>${hasRate || record.defectRate ? `<em>不良率 ${e(rate)}</em>` : ""}</div><div class="rail-measured"><span>实测状态</span><strong class="${record.measured ? "" : "is-warning"}">${text(record.measured || "待补充")}</strong></div></div><dl class="rail-fields"><div><dt>负责人</dt><dd>${text(record.owner, "未分配")}</dd></div><div><dt>当前阶段</dt><dd>${statusTag(record.stage || "D1", "info")}</dd></div><div><dt>闭环状态</dt><dd>${statusTag(closed ? "效果已验证" : "效果待验证", closed ? "success" : "warning")}</dd></div><div class="span-2"><dt>客户料号</dt><dd class="code-value">${text(record.customerPart, "未记录")}</dd></div><div><dt>批次</dt><dd>${text(record.batch, "未记录")}</dd></div><div><dt>最近更新</dt><dd>${date(record.updatedAt, true)}</dd></div></dl><p class="rail-description">${text(record.description, "尚未填写客诉描述")}</p><div class="rail-activity"><div class="rail-activity-head"><h2>最近活动</h2>${activity.length > 3 ? `<button type="button" class="text-link" data-action="toggle-activity">${expanded ? "收起动态" : "查看全部动态"}</button>` : ""}</div>${
		visibleActivity.length
			? `<ol class="rail-timeline">${visibleActivity.map((item) => `<li><span class="timeline-dot"></span><span class="timeline-text">${text(item.text)}</span><time>${shortDateTime(item.at)}</time></li>`).join("")}</ol>`
			: '<p class="rail-empty">还没有活动记录</p>'
	}</div></section></aside>`;
}

function shortDateTime(value) {
	const parsed = new Date(value || "");
	if (Number.isNaN(parsed.getTime())) return "—";
	return parsed.toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}

// 列表与详情只展示可读的短文件名，完整文件名保留在复制按钮中。
function shortSourceName(source) {
	const name = String(source || "").trim();
	if (!name) return "来源未记录";
	if (name.length <= 28) return name;
	const dot = name.lastIndexOf(".");
	const stemTail = dot > 0 ? name.slice(Math.max(0, dot - 6), dot) : name.slice(-6);
	const ext = dot > 0 ? name.slice(dot) : "";
	return `${name.slice(0, 8)}...${stemTail}${ext}`;
}

function evidenceSubtitle(item) {
	const kind = String(item.kind || "来源资料");
	const location = String(item.location || "").trim();
	return location ? `${kind} · ${location}` : kind;
}

function sourceStrength(item) {
	const value = String(item.strength || "").trim();
	if (!value) return "原始记录";
	return /^[a-d]$/i.test(value) ? `${value.toUpperCase()} 级` : value;
}

// 录入矩阵只接受对应类型文件；XLSX 等未配置解析器的格式仍可上传保存。
const UPLOAD_ACCEPT = ".pptx,.ppt,.pdf,.xlsx,.csv,.tsv,.log,.txt,.json,.jpg,.jpeg,.png,.webp,.eml,.msg";
const INTAKE_TYPES = [
	["report", "8D / 客诉报告", "自动切片 D1-D8 结论", "file", ".pptx,.ppt,.pdf"],
	["photo", "现场照片与影像", "提取缺陷框选与元数据", "camera", ".jpg,.jpeg,.png,.webp"],
	["log", "设备与测试日志", "解析工艺参数与异常值", "chart", ".csv,.tsv,.log,.txt"],
	["mail", "邮件与附件包", "抽取客户邮件与附件", "mail", ".eml,.txt"],
];

function fileExtension(name) {
	const parts = String(name || "").split(".");
	return parts.length > 1 ? parts.pop().toLowerCase() : "";
}

function attachmentIcon(name) {
	const ext = fileExtension(name);
	if (["jpg", "jpeg", "png", "webp"].includes(ext)) return "image";
	if (["csv", "tsv", "log", "txt", "json"].includes(ext)) return "chart";
	if (ext === "eml") return "mail";
	return "file";
}

export function attachmentKind(name) {
	const ext = fileExtension(name);
	if (["jpg", "jpeg", "png", "webp"].includes(ext)) return "现场照片";
	if (["csv", "tsv", "log", "txt", "json"].includes(ext)) return "设备与测试日志";
	if (ext === "eml") return "客户邮件";
	if (["pptx", "ppt", "pdf"].includes(ext)) return "客诉报告";
	return "案件资料";
}

// 队列结果全部来自服务端真实解析：页数、记录数和已关联证据数，不补充推测内容。
function attachmentOutcome(record, attachment) {
	if (attachment.parseStatus !== "parsed") return attachment.parseNote || "原件已保存，等待人工确认";
	const records = Array.isArray(attachment.records) ? attachment.records : [];
	const pages = records.filter((item) => item.fields?.page).length;
	if (pages) {
		const text = records.map((item) => item.text || "").join(" ");
		const stages = ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"].filter((key) => text.includes(key)).length;
		const linked = (record.evidence || []).filter((item) => item.attachmentId === attachment.id).length;
		return `${stages >= 4 ? "识别 8D 结构" : "解析报告文本"} · ${pages} 页${linked ? ` · 关联 ${linked} 条证据` : ""}`;
	}
	return `解析 ${records.length} 条记录`;
}

function attachmentStatus(attachment) {
	return attachment.parseStatus === "parsed" ? statusTag("已解析", "success") : statusTag("待确认", "warning");
}

function attachmentAction(record, attachment) {
	const linked = (record.evidence || []).filter((item) => item.attachmentId === attachment.id).length;
	if (linked)
		return `<button type="button" class="queue-action" data-action="show-attachment-evidence" data-attachment-id="${e(attachment.id)}">查看证据</button>`;
	const label = attachment.parseStatus === "parsed" ? "一键入链" : "确认入链";
	return `<button type="button" class="queue-action" data-action="ingest-attachment" data-attachment-id="${e(attachment.id)}">${label}</button>`;
}

function uploadQueueRows(state) {
	return (Array.isArray(state?.uploading) ? state.uploading : [])
		.map(
			(item) =>
				`<div class="queue-item is-processing"><span class="queue-file-icon">${icon("file", 15)}</span><strong class="queue-name" title="${e(item.name)}">${text(shortSourceName(item.name))}</strong><span class="queue-status">${statusTag(item.status === "failed" ? "失败" : item.status === "parsing" ? "解析中" : "上传中", item.status === "failed" ? "danger" : "info")}</span><span class="queue-outcome" title="${item.status === "failed" ? "未保存，请重新选择" : "等待服务器解析"}">${item.status === "failed" ? "未保存，请重新选择" : "等待服务器解析"}</span><span class="queue-action is-muted">—</span></div>`,
		)
		.join("");
}

function evidenceQueue(record, state) {
	const attachments = Array.isArray(record.attachments) ? record.attachments : [];
	const uploading = Array.isArray(state?.uploading) ? state.uploading : [];
	const rows = [
		uploadQueueRows(state),
		...attachments
			.slice()
			.reverse()
			.map((attachment) => {
				const outcome = attachmentOutcome(record, attachment);
				return `<div class="queue-item"><span class="queue-file-icon is-${text(fileExtension(attachment.name), "file")}">${icon(attachmentIcon(attachment.name), 15)}</span><strong class="queue-name" title="${text(attachment.name)}">${text(shortSourceName(attachment.name))}</strong><span class="queue-status">${attachmentStatus(attachment)}</span><span class="queue-outcome" title="${text(outcome)}">${text(outcome)}</span>${attachmentAction(record, attachment)}</div>`;
			}),
	].join("");
	return `<div class="intake-queue"><div class="queue-head"><strong>解析队列</strong><span class="queue-count">${attachments.length + uploading.length}</span></div><div class="queue-list">${rows || `<div class="queue-empty"><strong>还没有待解析资料</strong><small>上传后在这里查看解析结果并入链</small></div>`}</div></div>`;
}

function intakePanel(record, state) {
	const typeCards = INTAKE_TYPES.map(
		([key, title, note, iconName, accept]) =>
			`<button type="button" class="intake-type is-${key}" data-action="pick-upload" data-accept="${e(accept)}"><span class="intake-type-icon">${icon(iconName, 17)}</span><span class="intake-type-copy"><strong>${e(title)}</strong><small>${e(note)}</small></span>${icon("arrow", 13)}</button>`,
	).join("");
	return `<section class="evidence-card intake-card"><div class="intake-head"><div class="intake-title"><h2>添加证据与资料</h2><p>多模态质量资料自动切片、抽取与证据入链</p></div><div class="intake-actions">${button("从邮件导入", "pick-upload", { icon: "mail", attrs: { "data-accept": ".eml,.txt" } })}${button("从系统同步", "sync-evidence", { icon: "refresh" })}</div></div><div class="intake-matrix">${typeCards}</div><div class="intake-dropzone" data-dropzone data-action="pick-upload" role="button" tabindex="0" aria-label="选择资料文件"><span class="dropzone-icon">${icon("upload", 24)}</span><p>拖入 8D 报告、邮件、不良照片、设备日志、报表</p><small>支持 PPTX / PDF / XLSX / JPG / LOG / EML，单次最多 50 个文件</small><button type="button" class="btn btn-dark" data-action="pick-upload">选择文件</button></div><input type="file" multiple class="visually-hidden" data-upload-input accept="${UPLOAD_ACCEPT}">${evidenceQueue(record, state)}</section>`;
}

function evidencePanel(record, state) {
	const evidence = Array.isArray(record.evidence) ? record.evidence : [];
	const selected = evidence.find((item) => item.id === state?.selectedEvidence) || evidence[0];
	const showDetail = state?.evidenceMode === "detail" && selected;
	const list = evidence
		.map(
			(item) =>
				`<button type="button" class="source-item ${selected?.id === item.id ? "selected" : ""}" data-action="select-evidence" data-evidence-id="${e(item.id)}"><span class="source-item-id">${statusTag(item.status === "pending" ? "待确认" : "已确认", item.status === "pending" ? "warning" : "success")}</span><span class="source-item-copy"><strong title="${text(item.title)}">${text(item.title)}</strong><small title="${text(evidenceSubtitle(item))}">${text(evidenceSubtitle(item))}</small></span></button>`,
		)
		.join("");
	const right = showDetail
		? `<section class="evidence-card intake-card evidence-detail-card"><div class="detail-bar"><button type="button" class="text-link" data-action="back-to-intake">${icon("arrowLeft", 14)}<span>返回添加资料</span></button><span>证据详情</span></div>${sourceDetail(selected, record)}</section>`
		: intakePanel(record, state);
	return `<div class="case-panel evidence-panel"><div class="evidence-layout"><aside class="evidence-card evidence-index-card"><div class="evidence-index-head"><h1>案件证据<span class="count-badge">${evidence.length}</span></h1></div><div class="evidence-scroll">${list ? `<div class="source-list">${list}</div>` : emptyState("还没有证据", "上传资料后一键入链")}</div></aside>${right}</div></div>`;
}

function sourceDetail(item, record) {
	const linked = (record.hypotheses || []).filter(
		(hypothesis) =>
			(hypothesis.supportIds || []).includes(item.id) || (hypothesis.counterIds || []).includes(item.id),
	);
	const source = String(item.source || "").trim();
	const location = String(item.location || "").trim();
	const linkButton = `<button type="button" class="btn btn-primary" data-action="open-link-evidence-form" data-evidence-id="${e(item.id)}">${icon("plus", 14)}<span>立即关联假设</span></button>`;
	const linkedSection = linked.length
		? `<div class="linked-items"><div class="linked-head"><strong>关联假设</strong><span>${statusTag(`${linked.length} 条`, "info")}<button type="button" class="text-link" data-action="open-link-evidence-form" data-evidence-id="${e(item.id)}">追加关联</button></span></div>${linked.map((hypothesis) => `<div class="linked-item"><strong>${text(hypothesis.title)}</strong>${statusTag(HYPOTHESIS_STATUS_LABELS[hypothesis.status] || "待验证", hypothesis.status === "confirmed" ? "success" : "warning")}</div>`).join("")}</div>`
		: `<div class="hypothesis-link"><span class="hypothesis-link-icon">${icon("target", 16)}</span><p><strong>当前证据尚未关联到任何根因假设</strong></p>${linkButton}</div>`;
	return `<div class="source-detail"><div class="source-view-head"><div class="source-title-block"><div class="source-badge-line">${statusTag(item.status === "pending" ? "待确认" : "已确认", item.status === "pending" ? "warning" : "success")}</div><h2>${text(item.title)}</h2><div class="source-file-line">${source ? `<span class="source-file-text" title="${text(source)}">${text(item.kind, "来源资料")} · ${text(shortSourceName(source))}</span><button type="button" class="copy-btn" data-action="copy-source" data-copy="${text(source)}" aria-label="复制来源文件名" title="复制来源文件名">${icon("copy", 14)}</button>` : `<span class="source-file-text">来源未记录</span>`}${location ? `<span class="source-file-location">· ${text(location)}</span>` : ""}</div></div><div class="case-controls">${item.attachmentId ? button("打开原文", "view-attachment", { icon: "external", attrs: { "data-attachment-id": item.attachmentId } }) : ""}${item.status === "pending" ? button("确认证据", "confirm-evidence", { primary: true, icon: "check", attrs: { "data-evidence-id": item.id } }) : ""}</div></div><div class="source-badges"><span class="source-badge is-strong">来源强度 <b>${e(sourceStrength(item))}</b></span><span class="source-badge">业务时间 <b>${text(item.date ? date(item.date) : "未记录")}</b></span><span class="source-badge">工序 / 设备 <b>${text(item.process || item.machine, "未标注")}</b></span></div><div class="source-excerpt"><div class="excerpt-label">原文摘要</div><blockquote>${text(item.excerpt, "暂无原文摘要")}</blockquote></div>${linkedSection}</div>`;
}

function analysisPanel(record, state) {
	const hypotheses = Array.isArray(record.hypotheses) ? record.hypotheses : [];
	const evidence = Array.isArray(record.evidence) ? record.evidence : [];
	return `<div class="case-panel analysis-panel"><div class="panel-head"><div><div class="eyebrow">${text(record.stage || "D4")} · 假设与验证</div><h1 class="panel-title">调查分析</h1><p class="subtle">事实、假设、反证和结论保持清晰边界。</p></div><div class="case-controls">${button("添加假设", "open-hypothesis-form", { icon: "plus" })}${button("生成分析建议", "analyze-case", { primary: true, icon: "spark", disabled: state?.busy })}</div></div><div class="analysis-toolbar"><div class="analysis-fact"><span class="eyebrow">当前事实</span><strong>${text(record.measured, "待补充实测值")} <span>vs.</span> ${text(record.spec, "待补充规格")}</strong><small>${text(record.description, "尚未填写问题描述")}</small></div><div class="analysis-counts"><span>${statusTag(`${hypotheses.length} 条假设`, "info")}</span><span>${statusTag(`${evidence.length} 条证据`, "neutral")}</span></div></div><div class="hypothesis-list">${hypotheses.length ? hypotheses.map((item) => hypothesisCard(item, record, state)).join("") : emptyState("还没有分析假设", "点击“生成分析建议”或手动添加一条假设")}</div><div class="cause-columns"><section>${sectionTitle("发生原因", button("编辑", "open-cause-form", { icon: "file" }))}<div class="cause-value">${text(record.stageNotes?.occurrenceCause, "待确认")}</div></section><section>${sectionTitle("流出原因", button("编辑", "open-cause-form", { icon: "file" }))}<div class="cause-value">${text(record.stageNotes?.escapeCause, "待确认")}</div></section></div></div>`;
}

function hypothesisCard(item, record, _state) {
	const supportIds = item.supportIds || [];
	const counterIds = item.counterIds || [];
	const supportEvidence = supportIds
		.map((id) => (record.evidence || []).find((evidence) => evidence.id === id))
		.filter(Boolean);
	const counterEvidence = counterIds
		.map((id) => (record.evidence || []).find((evidence) => evidence.id === id))
		.filter(Boolean);
	const statusTone =
		item.status === "confirmed"
			? "success"
			: item.status === "supported"
				? "info"
				: item.status === "rejected"
					? "danger"
					: "warning";
	return `<article class="hypothesis-card" data-hypothesis-id="${e(item.id)}"><div class="hypothesis-head"><div><h2>${text(item.title)}</h2><small>${item.category === "escape" ? "流出原因" : "发生原因"} · ${text(item.confirmationSource, "案件分析")}</small></div><div class="hypothesis-actions">${statusTag(HYPOTHESIS_STATUS_LABELS[item.status] || "待验证", statusTone)}${item.status !== "confirmed" ? button("确认", "confirm-hypothesis", { icon: "check", attrs: { "data-hypothesis-id": item.id } }) : `<button type="button" class="btn btn-quiet" data-action="create-knowledge-candidate" data-hypothesis-id="${e(item.id)}">创建知识候选</button>`}<button type="button" class="icon-btn" data-action="open-hypothesis-form" data-hypothesis-id="${e(item.id)}" aria-label="编辑假设">${icon("file", 15)}</button></div></div><div class="hypothesis-body"><div class="hypothesis-row"><span>判断依据</span><p>${text(item.rationale, "尚未填写")}</p></div><div class="hypothesis-row"><span>判别方法</span><p>${text(item.check, "尚未填写")}</p></div><div class="hypothesis-row evidence-row"><span>支持证据</span><div>${supportEvidence.length ? supportEvidence.map((evidence) => `<button type="button" class="evidence-chip" data-action="select-evidence" data-evidence-id="${e(evidence.id)}">${text(evidence.title)}</button>`).join("") : `<span class="subtle">暂无</span>`}</div></div><div class="hypothesis-row evidence-row"><span>反证</span><div>${counterEvidence.length ? counterEvidence.map((evidence) => `<button type="button" class="evidence-chip counter" data-action="select-evidence" data-evidence-id="${e(evidence.id)}">${text(evidence.title)}</button>`).join("") : `<p>${text(item.counterCondition, "尚未记录")}</p>`}</div></div></div></article>`;
}

function actionsPanel(record) {
	const actions = Array.isArray(record.actions) ? record.actions : [];
	const closure = { ...(record.closure || {}), closed: record.closure?.status === "closed" };
	return `<div class="case-panel actions-panel"><div class="panel-head"><div><div class="eyebrow">责任、期限与验收</div><h1 class="panel-title">措施与闭环</h1><p class="subtle">措施状态与验收依据跟随案件保存。</p></div><div class="case-controls">${button("新增措施", "open-action-form", { primary: true, icon: "plus" })}${button(closure.closed ? "已结案" : "检查结案", "open-closure-form", { icon: "check" })}</div></div><div class="closure-strip"><div><span class="eyebrow">结案状态</span><strong>${closure.closed ? "已结案" : "处理中"}</strong></div><div>${statusTag(closure.closed ? `结案于 ${date(closure.closedAt)}` : "D6 / D7 / D8 尚未全部完成", closure.closed ? "success" : "warning")}</div></div><section>${sectionTitle("措施台账", actions.length ? statusTag(String(actions.length), "info") : "")}${actions.length ? `<div class="table-wrap"><table class="data-table action-table"><thead><tr><th>措施</th><th>责任人</th><th>截止日期</th><th>验收依据</th><th>状态</th><th></th></tr></thead><tbody>${actions.map((item) => `<tr><td><strong>${text(item.title)}</strong></td><td>${text(item.owner, "未分配")}</td><td>${text(item.due, "未设置")}</td><td>${text(item.acceptance, "待填写")}</td><td>${statusTag(ACTION_STATUS_LABELS[item.status] || item.status || "待开始", item.status === "done" ? "success" : item.status === "verify" ? "warning" : "neutral")}</td><td>${button("编辑", "open-action-form", { icon: "file", attrs: { "data-action-id": item.id } })}</td></tr>`).join("")}</tbody></table></div>` : emptyState("尚未建立措施", "措施需要责任人、期限和验收依据")}</section><section>${sectionTitle("结案检查")}${closureChecklist(record)}</section></div>`;
}

function closureChecklist(record) {
	const closure = record.closure || {};
	const checks = [
		["D6", "效果验证", closure.validation],
		["D7", "预防再发", closure.prevention],
		["D8", "报告签发", closure.reportIssued],
	];
	return `<div class="check-list">${checks.map(([code, label, value]) => `<div class="check-row"><span class="check-box ${value ? "checked" : ""}">${value ? icon("check", 11) : ""}</span><span class="check-code">${code}</span><strong>${label}</strong><span class="subtle">${value ? "已完成" : "待完成"}</span></div>`).join("")}</div>`;
}

function reportPill(label, tone) {
	return `<span class="report-pill report-pill-${e(tone)}">${e(label)}</span>`;
}

// 目录状态取自当前案件字段，只用于导航提示，不改写任何业务状态。
// 目录状态同时供案件报告页与全局报告中心使用。
export function reportTocItems(record) {
	const notes = record.stageNotes || {};
	const closure = record.closure || {};
	const actions = Array.isArray(record.actions) ? record.actions : [];
	const hypotheses = Array.isArray(record.hypotheses) ? record.hypotheses : [];
	const done = actions.filter((item) => item.status === "done").length;
	const confirmed = hypotheses.filter((item) => item.status === "confirmed").length;
	const pending = hypotheses.filter((item) => item.status === "pending" || item.status === "supported").length;
	return [
		["d1", "D1", "组建团队", notes.team || record.owner ? "done" : "empty", notes.team ? "组长与成员" : "待补充"],
		["d2", "D2", "问题描述", record.description ? "done" : "empty", "客诉现象与批次"],
		["d3", "D3", "围堵措施", notes.containment ? "done" : "empty", notes.containment ? "围堵已执行" : "待补充"],
		[
			"d4",
			"D4",
			"根本原因",
			pending ? "warning" : confirmed ? "done" : "empty",
			pending ? `${pending} 项待验证` : confirmed ? `${confirmed} 项已确认` : "待补充",
		],
		[
			"d5",
			"D5",
			"纠正措施",
			actions.length ? "done" : "empty",
			actions.length ? `${done}/${actions.length} 项完成` : "待补充",
		],
		["d6", "D6", "效果验证", closure.validation ? "done" : "current", closure.validation ? "已验证" : "持续跟进中"],
		["d7", "D7", "预防再发", closure.prevention ? "done" : "warning", closure.prevention ? "文件已修订" : "未修订"],
		[
			"d8",
			"D8",
			"结案",
			closure.status === "closed" ? "done" : "empty",
			closure.status === "closed" ? "已结案" : "未结案",
		],
	];
}

// 保存版本使用生成时的快照；实时草稿直接读取当前案件字段。
function reportModel(record, report) {
	const snapshot = report?.caseSnapshot || {};
	const caseValue = (key) => (report ? snapshot[key] : record[key]);
	const notes = record.stageNotes || {};
	const actions = Array.isArray(record.actions) ? record.actions : [];
	const closure = caseValue("closure") || {};
	// 早期版本只在 D2 正文中保存不良数量，按原记录显示。
	const recordedQuantity = report?.sections
		?.find((section) => /^D2\b/.test(section.title))
		?.text?.match(/^不良数量[：:]\s*(\d+)(?:\s*\/\s*(\d+))?\s*$/m);
	const quantity = caseValue("quantity") ?? (recordedQuantity ? Number(recordedQuantity[1]) : undefined);
	const total = caseValue("quantityTotal") ?? (recordedQuantity?.[2] ? Number(recordedQuantity[2]) : undefined);
	const rate =
		caseValue("defectRate") ||
		(!report && total > 0 && Number.isFinite(quantity) ? `${((quantity / total) * 100).toFixed(1)}%` : "");
	const sectionTexts = report
		? (report.sections || []).map((section) => section.text || "")
		: [
				notes.team || "",
				record.description || "",
				notes.containment || "",
				[notes.d4, notes.occurrenceCause, notes.escapeCause].filter(Boolean).join("\n"),
				actions.map((item) => `${item.title}（${ACTION_STATUS_LABELS[item.status] || "待开始"}）`).join("\n"),
				notes.d6 || "",
				notes.d7 || "",
				closure.status === "closed" ? "已结案" : "未结案",
			];
	return {
		isDraft: !report,
		report,
		title: report?.title || `${record.title || "客诉"} · 8D 质量改善报告`,
		caseTitle: caseValue("title"),
		number: caseValue("number"),
		customer: caseValue("customer"),
		part: caseValue("part"),
		customerPart: caseValue("customerPart"),
		severity: caseValue("severity"),
		quantity,
		total,
		rate,
		closure,
		sectionTexts,
		sources: report ? report.sources || [] : (record.evidence || []).filter((item) => item.status !== "pending"),
	};
}

function reportVersions(record, selected, state) {
	const reports = [...(Array.isArray(record.reports) ? record.reports : [])].sort((a, b) =>
		String(b.createdAt).localeCompare(String(a.createdAt)),
	);
	const draftItem = `<button type="button" class="report-version ${selected ? "" : "selected"}" data-action="select-report" data-report-id=""><span class="report-version-title"><strong>${text(record.title)} · 8D 报告</strong>${reportPill("未保存", "amber")}</span><span class="report-version-meta">实时草稿 · 基于当前案件数据</span></button>`;
	const savedItems = reports
		.map(
			(item) =>
				`<button type="button" class="report-version ${item.id === selected?.id ? "selected" : ""}" data-action="select-report" data-report-id="${e(item.id)}"><span class="report-version-title"><strong>${text(item.title)}</strong>${reportPill(item.status || "已保存", "green")}</span><span class="report-version-meta">${date(item.createdAt, true)} · ${(item.sections || []).length} 节</span></button>`,
		)
		.join("");
	const exportHistory = selected?.exports?.length
		? `<div class="report-export-history"><span>最近导出</span>${selected.exports
				.slice(-2)
				.reverse()
				.map(
					(item) =>
						`<a href="/api/cases/${e(record.id)}/reports/${e(selected.id)}/exports/${e(item.id)}">${text(item.format.toUpperCase())} · ${text(item.fileName)}</a>`,
				)
				.join("")}</div>`
		: "";
	return `<section class="report-side-card report-version-card"><div class="report-card-head"><h2>报告版本 <span class="count-badge">${reports.length}</span></h2>${state?.reportId ? "" : reportPill("草稿", "blue")}</div><div class="report-version-list">${draftItem}${savedItems}</div>${exportHistory}</section>`;
}

function reportToc(record) {
	const items = reportTocItems(record);
	return `<section class="report-side-card report-toc-card"><div class="report-card-head"><h2>报告目录 <span>当前案件进度</span></h2></div><div class="report-toc">${items
		.map(
			([key, code, label, tone, note]) =>
				`<button type="button" class="report-toc-item is-${e(tone)}" data-action="jump-report" data-section="${e(key)}"${tone === "current" ? ' aria-current="step"' : ""}><span class="report-toc-dot"></span><span class="report-toc-code">${e(code)}</span><span class="report-toc-label">${e(label)}</span><span class="report-toc-note">${e(note)}</span></button>`,
		)
		.join("")}</div></section>`;
}

export function reportChecks(record) {
	const closure = record.closure || {};
	const pending = (record.hypotheses || []).filter(
		(item) => item.status === "pending" || item.status === "supported",
	).length;
	return [
		pending ? `${pending} 项假设仍待验证` : "",
		closure.validation ? "" : "D6 效果验证持续跟进中",
		closure.prevention ? "" : "D7 规范与 FMEA 未修订",
		String(record.stageNotes?.d4 || "").includes("曝光能量") ? "曝光能量缺 mJ 闭环值" : "",
	].filter(Boolean);
}

function reportChecksCard(record, state) {
	const checks = reportChecks(record);
	const hidden = Boolean(state?.hideInternal);
	return `<section class="report-side-card report-check-card"><div class="report-card-head"><h2>${icon("alert", 14)}客户输出前检查</h2>${checks.length ? reportPill(`${checks.length} 项待处理`, "amber") : reportPill("可输出", "green")}</div>${checks.length ? `<ul class="report-check-list">${checks.map((item) => `<li>${text(item)}</li>`).join("")}</ul>` : `<p class="report-check-empty">当前没有阻塞项。</p>`}<div class="report-switch-row"><span>隐藏内部核对标签</span><button type="button" class="report-switch ${hidden ? "is-on" : ""}" role="switch" aria-checked="${hidden}" data-action="toggle-report-tags" aria-label="隐藏内部核对标签"><span></span></button></div></section>`;
}

// A4 报告纸由案件报告页与全局报告中心共用，保持同一套结构化版式。
export function reportPaper(record, report, state) {
	const model = reportModel(record, report);
	const notes = record.stageNotes || {};
	const actions = Array.isArray(record.actions) ? record.actions : [];
	const hypotheses = Array.isArray(record.hypotheses) ? record.hypotheses : [];
	const closure = model.closure || {};
	const isDraft = model.isDraft;
	const team = notes.team || "";
	const lead = team.match(/组长[：:]\s*([^（(；;]+)/)?.[1]?.trim() || record.owner || "待指定";
	const memberCount = (team.match(/成员[：:]\s*(.+)/)?.[1] || "")
		.split(/[、，]/)
		.map((name) => name.trim())
		.filter(Boolean).length;
	const complaintDate =
		(notes.d1 || "").match(/客诉时间\s*([0-9/]+)/)?.[1] ||
		(record.description || "").match(/^(\d{4}\/\d{1,2}\/\d{1,2})/)?.[1] ||
		"";
	const containmentItems = notes.containment
		? notes.containment
				.split(/[；;]/)
				.map((item) => item.trim())
				.filter(Boolean)
		: [];
	const d4Items = notes.d4
		? notes.d4
				.split(/[；;]/)
				.map((item) => item.trim())
				.filter(Boolean)
		: [];
	const exposureItem = d4Items.find((item) => item.includes("曝光能量")) || "";
	const d4Facts = d4Items.filter((item) => item !== exposureItem);
	const exposure = exposureItem.match(/客诉料号曝光能量\s*([0-9]+\s*mJ)/)?.[1] || "";
	const benchmark = exposureItem.match(/非客诉料号\s*([≥>]\s*[0-9]+\s*mJ)/)?.[1] || "";
	const quantityLabel =
		Number.isFinite(model.quantity) && Number.isFinite(model.total) && model.total > 0
			? `${model.quantity}/${model.total}`
			: Number.isFinite(model.quantity)
				? `${model.quantity} pcs`
				: "未记录";
	const paragraphs = (value) =>
		String(value || "")
			.split(/\n+/)
			.map((item) => item.trim())
			.filter(Boolean);
	const paragraphHtml = (items, fallback = "待补充") =>
		(items.length ? items : [fallback]).map((item) => `<p class="paper-copy">${text(item)}</p>`).join("");
	const internalNotes = isDraft
		? [
				closure.validation ? "" : "D6 效果验证仍在持续跟进，尚未完成闭环。",
				closure.prevention ? "" : "D7 产品开发规范、FMEA、测试规范、CP、SOP 均未修订。",
				exposure ? "曝光能量仅以曝光格数记录，未提供 mJ 闭环值。" : "",
			].filter(Boolean)
		: Array.isArray(report.internalNotes)
			? report.internalNotes
			: [];
	const d1Body = isDraft
		? `<p class="paper-lead">组长 ${text(lead)}${memberCount ? ` · ${memberCount} 名核心成员` : ""}</p>${paragraphHtml(paragraphs(team))}`
		: paragraphHtml(paragraphs(model.sectionTexts[0]));
	const d2Body = isDraft
		? `${complaintDate ? `<p class="paper-lead">${text(complaintDate)} · 客户投诉</p>` : ""}${paragraphHtml(paragraphs(record.description))}`
		: paragraphHtml(paragraphs(model.sectionTexts[1]));
	const d3Body = isDraft
		? `<ul class="paper-list">${containmentItems.map((item) => `<li>${text(item)}</li>`).join("") || "<li>待补充</li>"}</ul>`
		: paragraphHtml(paragraphs(model.sectionTexts[2]));
	const d4Body = isDraft
		? `<ul class="paper-list">${d4Facts.map((item) => `<li>${text(item)}</li>`).join("") || "<li>待补充</li>"}</ul>${
				exposure
					? `<div class="paper-highlight"><span>客诉料号曝光能量</span><strong>${text(exposure)}</strong><span>非客诉料号</span><strong>${text(benchmark, "—")}</strong></div>`
					: ""
			}${
				hypotheses.length
					? `<div class="paper-tags">${hypotheses
							.map((item) =>
								reportPill(
									`${item.category === "escape" ? "流出" : "发生"} · ${item.title}`,
									item.status === "confirmed" ? "green" : item.status === "rejected" ? "gray" : "amber",
								),
							)
							.join("")}</div>`
					: ""
			}`
		: paragraphHtml(paragraphs(model.sectionTexts[3]));
	const d5Body = isDraft
		? actions.length
			? `<div class="paper-action-list">${actions.map((item) => `<span class="paper-action ${item.status === "done" ? "is-done" : "is-doing"}">${icon(item.status === "done" ? "check" : "clock", 11)}${text(item.title)}</span>`).join("")}</div>`
			: `<p class="paper-copy">待补充</p>`
		: paragraphHtml(paragraphs(model.sectionTexts[4]));
	const d6Body = isDraft ? paragraphHtml(paragraphs(notes.d6)) : paragraphHtml(paragraphs(model.sectionTexts[5]));
	const d7Text = isDraft ? notes.d7 : model.sectionTexts[6];
	const d8Text = isDraft
		? closure.status === "closed"
			? "已结案。"
			: "未结案，待 D6 / D7 完成后签发。"
		: model.sectionTexts[7];
	const severityLabel = SEVERITY_LABELS[model.severity] || "未分级";
	return `<article class="report-paper${state?.hideInternal ? " hide-internal" : ""}" data-report-paper><header class="report-paper-head"><div class="paper-brand"><span class="paper-brand-mark">MK</span><div><strong>满坤品质工程</strong><small>MANKUN QUALITY ENGINEERING</small></div></div><div class="paper-head-meta">${isDraft ? reportPill("实时草稿", "amber") : reportPill("已保存", "green")}<span>${isDraft ? `数据更新 ${date(record.updatedAt, true)}` : `版本 ${date(report.createdAt, true)}`}</span></div></header><div class="paper-title"><h2>${text(model.title)}</h2><p>报告编号：${text(model.number)} <span class="paper-subline-sep">|</span> ${text(model.customer, "未填写")} · ${text(model.caseTitle)} <span class="paper-subline-sep">|</span> ${isDraft ? `数据更新 ${date(record.updatedAt, true)}` : `生成于 ${date(report.createdAt, true)}`}</p></div><div class="paper-facts"><div class="paper-fact"><span>客户</span><strong>${text(model.customer, "未填写")}</strong></div><div class="paper-fact"><span>MK 料号</span><strong class="paper-code">${text(model.part, "未填写")}</strong></div><div class="paper-fact"><span>机型</span><strong>${text(model.customerPart, "未填写")}</strong></div><div class="paper-fact is-critical"><span>不良</span><strong>${text(quantityLabel)} <em>${model.rate ? `(${text(model.rate)})` : ""}</em></strong><small>${e(severityLabel)}</small></div></div><div class="paper-grid-2"><section class="paper-block" id="report-sec-d1"><div class="paper-block-head"><span class="paper-step">D1</span><h3>组建团队</h3>${reportPill(isDraft ? "已记录" : "已填写", "green")}</div>${d1Body}</section><section class="paper-block" id="report-sec-d2"><div class="paper-block-head"><span class="paper-step">D2</span><h3>问题描述</h3>${reportPill(isDraft ? "已确认" : "已填写", "green")}</div>${d2Body}</section></div><div class="paper-grid-2"><section class="paper-block" id="report-sec-d3"><div class="paper-block-head"><span class="paper-step">D3</span><h3>围堵措施</h3>${isDraft ? reportPill("已确认事实", "green") : reportPill("保存版本", "gray")}</div>${d3Body}</section><section class="paper-block" id="report-sec-d4"><div class="paper-block-head"><span class="paper-step">D4</span><h3>根本原因</h3>${isDraft ? reportPill("已确认事实", "green") : reportPill("保存版本", "gray")}${isDraft && exposure ? `<span class="paper-internal-tag">${reportPill("待核查", "amber")}</span>` : ""}</div>${d4Body}</section></div><section class="paper-block paper-flow" id="report-sec-d5"><div class="paper-flow-row"><div class="paper-flow-head"><span class="paper-step">D5</span><h3>纠正措施</h3><span class="paper-flow-meta">${isDraft ? `${actions.filter((item) => item.status === "done").length}/${actions.length} 项完成` : "保存版本"}</span></div>${d5Body}</div><div class="paper-flow-row" id="report-sec-d6"><div class="paper-flow-head"><span class="paper-step">D6</span><h3>效果验证</h3><span class="paper-flow-meta">${closure.validation ? reportPill("已验证", "green") : reportPill("持续跟进中", "amber")}</span></div>${d6Body}</div></section><div class="paper-grid-2"><section class="paper-block" id="report-sec-d7"><div class="paper-block-head"><span class="paper-step">D7</span><h3>预防再发</h3>${closure.prevention ? reportPill("已修订", "green") : reportPill("未修订", "amber")}</div>${paragraphHtml(paragraphs(d7Text))}</section><section class="paper-block" id="report-sec-d8"><div class="paper-block-head"><span class="paper-step">D8</span><h3>结案</h3>${closure.status === "closed" ? reportPill("已结案", "green") : reportPill("未结案", "gray")}</div>${paragraphHtml(paragraphs(d8Text))}</section></div><footer class="paper-foot"><span>引用证据 <strong>${model.sources.length}</strong> 条</span><span class="paper-foot-list">${model.sources
		.map(
			(item) =>
				`<span class="paper-source"><strong>${text(item.title)}</strong> · ${text(item.source)} · ${text(item.location, "位置未记录")}</span>`,
		)
		.join("")}</span></footer>${
		internalNotes.length
			? `<aside class="paper-internal"><strong>内部核对提示</strong><ul>${internalNotes.map((item) => `<li>${text(item)}</li>`).join("")}</ul></aside>`
			: ""
	}</article>`;
}

function reportsPanel(record, state) {
	const reports = Array.isArray(record.reports) ? record.reports : [];
	const selected = state?.reportId ? reports.find((item) => item.id === state.reportId) || null : null;
	const exportDisabled = !selected;
	return `<div class="case-panel reports-panel"><div class="report-layout"><aside class="report-side">${reportVersions(record, selected, state)}${reportToc(record)}${reportChecksCard(record, state)}</aside><section class="report-main"><div class="report-toolbar"><div class="report-toolbar-copy"><span class="eyebrow">可追溯的客户输出</span><h1>8D 报告预览</h1></div><div class="case-controls">${button("生成报告", "open-report-form", { primary: true, icon: "file" })}${button("导出 PDF", "export-report", { icon: "download", disabled: exportDisabled, attrs: { "data-format": "pdf", "data-report-id": selected?.id || "", title: exportDisabled ? "先保存报告版本后可导出" : "导出当前版本 PDF" } })}${button("导出 PPTX", "export-report", { icon: "download", disabled: exportDisabled, attrs: { "data-format": "pptx", "data-report-id": selected?.id || "", title: exportDisabled ? "先保存报告版本后可导出" : "导出当前版本 PPTX" } })}</div></div><div class="report-canvas" data-report-canvas>${reportPaper(record, selected, state)}</div></section></div></div>`;
}

function modalShell(title, body, formName, submitLabel, submitAction = "submit-form") {
	return `<div class="case-modal" data-modal="${e(formName)}" role="dialog" aria-modal="true" aria-labelledby="case-modal-title"><div class="modal-backdrop" data-action="close-form"></div><div class="modal-dialog"><div class="modal-header"><h2 id="case-modal-title">${e(title)}</h2><button type="button" class="icon-btn" data-action="close-form" aria-label="关闭">${icon("close", 17)}</button></div>${formShell(formName, body, submitLabel, { submitAction })}</div></div>`;
}

function caseForm(record) {
	return modalShell(
		"编辑案件",
		formField("案件名称", "title", record.title, { required: true }) +
			formField("客户", "customer", record.customer, { required: true }) +
			formField("满坤料号", "part", record.part, { required: true }) +
			formField("客户料号 / 机型", "customerPart", record.customerPart) +
			formField("批次", "batch", record.batch) +
			formField("生产日期", "productionDate", record.productionDate) +
			formField("生产日期状态", "productionDateStatus", record.productionDateStatus || "confirmed", {
				type: "select",
				options: [
					["confirmed", "已核对"],
					["needs-review", "待核对"],
				],
			}) +
			formField("客诉描述", "description", record.description, { type: "textarea", rows: 4, required: true }) +
			formField("图纸规格", "spec", record.spec) +
			formField("客户实测", "measured", record.measured) +
			formField("不良数量", "quantity", record.quantity, { type: "number" }) +
			formField("送检总数", "quantityTotal", record.quantityTotal, { type: "number" }) +
			formField("负责人", "owner", record.owner) +
			formField("严重度", "severity", record.severity, {
				type: "select",
				options: [
					["critical", "严重"],
					["major", "主要"],
					["minor", "一般"],
				],
			}),
		"case",
		"保存案件",
		"save-case",
	);
}

function evidenceForm(payload = {}) {
	const current = payload || {};
	// 从解析队列“确认入链”进入时预填资料信息，由人工确认后再保存。
	return modalShell(
		current.attachmentId ? "确认资料入链" : "添加证据",
		formField("证据标题", "title", current.title || "", { required: true }) +
			formField("类型", "kind", current.kind || "资料", { required: true }) +
			formField("来源", "source", current.source || "", { required: true }) +
			formField("来源位置", "location", current.location || "") +
			formField("业务时间", "date", current.date || "", { type: "datetime-local" }) +
			formField("原文摘录", "excerpt", current.excerpt || "", { type: "textarea", rows: 4 }) +
			formField("来源强度", "strength", current.strength || "A", {
				type: "select",
				options: [
					["A", "A · 原始记录"],
					["B", "B · 二手记录"],
					["C", "C · 口述或未确认"],
				],
			}),
		formField("确认状态", "status", current.status || (current.attachmentId ? "confirmed" : "pending"), {
			type: "select",
			options: [
				["pending", "待确认"],
				["confirmed", "已确认"],
			],
		}),
		"evidence",
		current.attachmentId ? "确认入链" : "加入证据链",
		"add-evidence",
	);
}

function hypothesisForm(_record, hypothesis) {
	const current = hypothesis || {};
	return modalShell(
		hypothesis ? "编辑假设" : "添加假设",
		formField("假设标题", "title", current.title, { required: true }) +
			formField("分析类别", "category", current.category || "occurrence", {
				type: "select",
				options: [
					["occurrence", "发生原因"],
					["escape", "流出原因"],
				],
			}) +
			formField("判断依据", "rationale", current.rationale, { type: "textarea", rows: 4 }) +
			formField("判别方法", "check", current.check, { type: "textarea", rows: 3 }) +
			formField("反证条件", "counterCondition", current.counterCondition, { type: "textarea", rows: 3 }),
		"hypothesis",
		hypothesis ? "保存假设" : "添加假设",
		hypothesis ? "save-hypothesis" : "add-hypothesis",
	);
}

function actionForm(action) {
	const current = action || {};
	return modalShell(
		action ? "编辑措施" : "新增措施",
		formField("措施内容", "title", current.title, { required: true }) +
			formField("责任人", "owner", current.owner, { required: true }) +
			formField("截止日期", "due", current.due, { type: "date" }) +
			formField("验收依据", "acceptance", current.acceptance, { type: "textarea", rows: 3 }) +
			formField("状态", "status", current.status || "todo", {
				type: "select",
				options: Object.entries(ACTION_STATUS_LABELS),
			}),
		"action",
		action ? "保存措施" : "新增措施",
		action ? "save-action" : "add-action",
	);
}

function reportForm(record) {
	const hypotheses = (record.hypotheses || [])
		.filter((item) => item.status === "confirmed")
		.map(
			(item) =>
				`${item.category === "escape" ? "流出原因" : "发生原因"}：${item.title}（${HYPOTHESIS_STATUS_LABELS[item.status] || "待验证"}）${item.rationale ? `\n${item.rationale}` : ""}`,
		)
		.join("\n\n");
	const actions = (record.actions || [])
		.map((item) => `${item.title}（${ACTION_STATUS_LABELS[item.status] || "待开始"}）`)
		.join("\n");
	const closure = record.closure || {};
	const stageNotes = record.stageNotes || {};
	const sections = [
		[
			"D1 组建团队",
			[record.owner ? `负责人：${record.owner}` : "负责人待指定", stageNotes.team ? `团队：${stageNotes.team}` : ""]
				.filter(Boolean)
				.join("\n"),
		],
		[
			"D2 问题描述",
			`客户：${record.customer || "未填写"}\nMK 料号：${record.part || "未填写"}\n客户料号 / 机型：${record.customerPart || "未填写"}\n批次：${record.batch || "未填写"}\n描述：${record.description || "未填写"}\n规格：${record.spec || "未填写"}\n实测：${record.measured || "未填写"}\n不良数量：${record.quantityTotal ? `${record.quantity}/${record.quantityTotal}` : (record.quantity ?? "未填写")}`,
		],
		[
			"D3 临时围堵",
			[stageNotes.containment, stageNotes.riskScope ? `风险范围：${stageNotes.riskScope}` : ""]
				.filter(Boolean)
				.join("\n") || "待补充",
		],
		[
			"D4 根因分析",
			[
				stageNotes.d4,
				stageNotes.fiveWhyOccurrence ? `发生 5Why：${stageNotes.fiveWhyOccurrence}` : "",
				stageNotes.fiveWhyEscape ? `流出 5Why：${stageNotes.fiveWhyEscape}` : "",
				stageNotes.occurrenceCause,
				stageNotes.escapeCause,
				hypotheses,
			]
				.filter(Boolean)
				.join("\n\n") || "待补充",
		],
		["D5 纠正措施", actions || "待补充"],
		[
			"D6 效果验证",
			[closure.validation ? "效果验证已确认" : "效果验证待完成", stageNotes.d6, closure.note]
				.filter(Boolean)
				.join("\n"),
		],
		["D7 预防再发", stageNotes.d7 || (closure.prevention ? "预防再发文件已更新" : "预防再发文件待确认")],
		["D8 结案", closure.status === "closed" ? "已结案" : "未结案"],
	];
	return modalShell(
		"生成报告",
		formField("报告标题", "title", `${record.title || "客诉"} · 8D 质量改善报告`, { required: true }) +
			sections
				.map(([title, value], index) => formField(title, `section_${index}`, value, { type: "textarea", rows: 4 }))
				.join("") +
			formField("包含引用资料", "includeSources", "yes", {
				type: "select",
				options: [
					["yes", "包含"],
					["no", "不包含"],
				],
			}),
		"report",
		"生成并保存",
		"create-report",
	);
}

function closureForm(record) {
	const closure = { ...(record.closure || {}), closed: record.closure?.status === "closed" };
	return modalShell(
		"结案检查",
		`<div class="closure-form-list"><label class="check-input"><input type="checkbox" name="validation"${closure.validation ? " checked" : ""}><span>效果验证已完成</span></label><label class="check-input"><input type="checkbox" name="prevention"${closure.prevention ? " checked" : ""}><span>预防再发文件已更新</span></label><label class="check-input"><input type="checkbox" name="reportIssued"${closure.reportIssued ? " checked" : ""}><span>报告已签发</span></label></div>${formField("结案说明", "note", closure.note, { type: "textarea", rows: 4 })}`,
		"closure",
		closure.closed ? "保存结案信息" : "保存结案检查",
		"save-closure",
	);
}

function queryPanel(record, state) {
	const results = state?.queryResults || [];
	const queryStatus = state?.queryStatus || "";
	const queryTotal = Number.isFinite(state?.queryTotal) && state.queryTotal > 0 ? state.queryTotal : results.length;
	const queryTruncated = state?.queryTruncated === true;
	const query = record.query || record.queryDefaults || {};
	const source = state?.querySource ?? query.source ?? record.querySource ?? "";
	const term = state?.queryTerm ?? query.term ?? "";
	const from = state?.queryFrom ?? query.from ?? record.productionFrom ?? "";
	const to = state?.queryTo ?? query.to ?? record.productionTo ?? "";
	const resultState =
		queryStatus === "running"
			? emptyState("正在查询", "请稍候。")
			: queryStatus === "failed"
				? emptyState("查询失败", "请修改关键词或时间范围后重试。")
				: queryStatus === "unavailable"
					? emptyState("当前文件无法查询", "请先确认文件解析状态，或选择其他已解析文件。")
					: queryStatus === "no_match"
						? emptyState("没有符合条件的记录", "调整关键词或时间范围后重试。")
						: state?.queryExecuted
							? emptyState("没有查询结果", "选择案件文件并运行查询。")
							: emptyState("选择案件文件并运行查询", "查询结果会先供核对，确认后才进入证据链。");
	const resultSummary =
		queryStatus === "ok" ? `${queryTotal} 条${queryTruncated ? `，已显示前 ${results.length} 条` : ""}` : "";
	return `<section class="query-panel"><div class="panel-head"><div><h2>查询案件资料</h2><p class="subtle">筛选已载入文件中的文本和表格记录，确认后保存为案件证据。</p></div></div><form class="case-form query-form" data-form="query"><div class="form-grid">${formField(
		"案件文件",
		"source",
		source,
		{ type: "select", options: [["", "选择案件文件"]] },
	)}${formField("关键词", "term", term, { placeholder: "输入设备、工序或批次关键词" })}${formField("开始时间", "from", from, { type: "datetime-local" })}${formField("结束时间", "to", to, { type: "datetime-local" })}</div><div class="form-actions">${button("运行查询", "run-query", { primary: true, icon: "search", type: "submit" })}</div></form>${results.length ? `<div class="query-results"><div class="section"><h3>查询结果</h3>${statusTag(resultSummary, "info")}</div><p class="subtle">来源文件：${text(state?.querySourceName, "案件附件")} · 条件：${text(term, "全部关键词")}${from ? ` · 起始 ${text(from)}` : ""}${to ? ` · 截止 ${text(to)}` : ""}</p><div class="table-wrap"><table class="data-table"><thead><tr><th>业务时间</th><th>行</th><th>记录</th><th></th></tr></thead><tbody>${results.map((item, index) => `<tr><td>${text(item.timestamp || item.date, "未记录")}</td><td>${text(item.line, "—")}</td><td>${text(item.text, "—")}</td><td>${button("确认并加入证据", "save-query-evidence", { icon: "plus", attrs: { "data-result-index": index } })}</td></tr>`).join("")}</tbody></table></div></div>` : resultState}</section>`;
}

/** 根据当前页签渲染案件内容。控制器可在外层追加 queryPanel 或 modal。 */
export function renderPanel(record, tab = "overview", state = {}) {
	if (!record) return emptyState("尚未选择案件", "从案件工作台打开一个案件");
	const activeTab = TAB_LABELS[tab] ? tab : "overview";
	const panel =
		activeTab === "overview"
			? overviewPanel(record, state)
			: activeTab === "evidence"
				? evidencePanel(record, state)
				: activeTab === "analysis"
					? analysisPanel(record, state)
					: activeTab === "query"
						? queryPanel(record, state)
						: activeTab === "actions"
							? actionsPanel(record, state)
							: reportsPanel(record, state);
	// 证据链与报告需要独占画布承载双栏，其他页签保留右栏属性。
	const isEvidence = activeTab === "evidence";
	const isReport = activeTab === "reports";
	const wide = isEvidence || isReport;
	const bodyClass = wide ? "case-detail-body is-wide" : "case-detail-body";
	const mainClass = isEvidence
		? "case-detail-main is-evidence"
		: isReport
			? "case-detail-main is-report"
			: "case-detail-main";
	return `<div class="case-detail">${caseHeader(record, activeTab, state)}<div class="${bodyClass}"><div class="${mainClass}">${panel}</div>${wide ? "" : caseRail(record, state)}</div></div>`;
}

export const caseForms = Object.freeze({
	case: caseForm,
	evidence: evidenceForm,
	hypothesis: hypothesisForm,
	action: actionForm,
	report: reportForm,
	closure: closureForm,
	query: queryPanel,
});

export function renderCaseForm(name, record, payload) {
	const renderer = caseForms[name];
	if (!renderer) return "";
	return name === "hypothesis"
		? renderer(record, payload)
		: name === "action"
			? renderer(payload)
			: name === "query"
				? renderer(record, payload || {})
				: name === "evidence"
					? renderer(payload || {})
					: renderer(record);
}
