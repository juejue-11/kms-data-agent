import { attachmentKind, e, icon, renderCaseForm, renderPanel } from "./panels.js";

// 页面状态只缓存当前视图，案件本身始终从同一个所有者隔离的服务端接口读取。
const root = document.getElementById("case-app");
const breadcrumb = document.getElementById("case-breadcrumb-current");
const toastNode = document.getElementById("case-toast");
const viewTabs = {
	dashboard: "overview",
	evidence: "evidence",
	analysis: "analysis",
	query: "query",
	actions: "actions",
	reports: "reports",
};
const state = {
	cases: [],
	current: null,
	view: "dashboard",
	tab: "overview",
	query: "",
	severity: "",
	page: 1,
	pageSize: 10,
	busy: false,
	selectedEvidence: null,
	evidenceMode: "intake",
	uploading: [],
	queryResults: null,
	queryExecuted: false,
	querySource: "",
	queryTerm: "",
	queryFrom: "",
	queryTo: "",
	reportId: null,
	hideInternal: false,
	activityExpanded: false,
	knowledgeQuery: "",
	knowledgeStatus: "",
	workspaceQuery: "",
	globalEvidenceId: "",
	globalHypothesisId: "",
	globalAttachmentId: "",
	globalActionId: "",
	globalReportCaseId: "",
	globalMediaRecordId: "",
	globalMediaPage: 0,
	globalMediaImages: [],
	globalMediaIndex: 0,
	evidenceCaseId: "",
	evidenceCasePickerOpen: false,
	evidenceCarouselOffset: 0,
	analysisCaseId: "",
	analysisCasePickerOpen: false,
	analysisCarouselOffset: 0,
	actionsCaseId: "",
	actionsCasePickerOpen: false,
	actionsCarouselOffset: 0,
	knowledgeEdit: null,
	form: "",
	error: "",
};
let toastTimer;

// 侧边栏高亮的唯一来源是当前路由：所有菜单共享 /cases 前缀，因此按 view 参数精确匹配。
function activeNavigationView() {
	const path = window.location.pathname.replace(/\/+$/, "") || "/";
	if (path !== "/cases") return "";
	const requested = new URLSearchParams(window.location.search).get("view") || "dashboard";
	return requested in viewTabs || requested === "knowledge" ? requested : "dashboard";
}

function syncNavigation() {
	const activeView = activeNavigationView();
	for (const link of document.querySelectorAll(".case-nav-item[data-view]")) {
		const view = link.dataset.view;
		const active = activeView === view;
		link.classList.toggle("is-active", active);
		if (active) link.setAttribute("aria-current", "page");
		else link.removeAttribute("aria-current");
		const iconNode = link.querySelector(".nav-icon");
		if (iconNode) iconNode.innerHTML = icon(link.dataset.icon || "file", 18);
		const params = new URLSearchParams();
		if (view !== "dashboard") params.set("view", view);
		// 工作台入口必须回到完整案件列表，不能携带当前案件 ID 继续停留在详情页。
		if (state.current && view !== "dashboard" && viewTabs[view]) params.set("caseId", state.current.id);
		link.href = `/cases${params.size ? `?${params}` : ""}`;
	}
}

function setRoute(view, caseId = state.current?.id) {
	state.view = view;
	state.tab = viewTabs[view] || "overview";
	state.queryOpen = view === "query";
	const params = new URLSearchParams();
	if (view !== "dashboard") params.set("view", view);
	if (caseId && viewTabs[view]) params.set("caseId", caseId);
	history.pushState({}, "", `/cases${params.size ? `?${params}` : ""}`);
}

async function api(path, options = {}) {
	const response = await fetch(path, {
		...options,
		credentials: "same-origin",
		headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
	});
	const value = response.status === 204 ? null : await response.json().catch(() => null);
	if (!response.ok) throw new Error(value?.error?.message || value?.error?.code || "请求失败");
	return value;
}

function notify(message, isError = false) {
	toastNode.textContent = message;
	toastNode.dataset.error = String(isError);
	toastNode.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => {
		toastNode.hidden = true;
	}, 3400);
}

function stageName(stage) {
	return (
		{
			D1: "组建团队",
			D2: "问题描述",
			D3: "临时围堵",
			D4: "根因分析",
			D5: "纠正措施",
			D6: "效果验证",
			D7: "预防再发",
			D8: "结案",
		}[stage] || "处理中"
	);
}

async function loadCases() {
	state.cases = await api("/api/cases");
	state.error = "";
	state.current = state.current ? state.cases.find((item) => item.id === state.current.id) || null : null;
}

function renderDashboard() {
	breadcrumb.textContent = "全部案件";
	// 摘要与待办均从当前案件字段计算，避免工作台展示演示数据。
	const visible = state.cases
		.filter((item) => {
			const needle = state.query.trim().toLocaleLowerCase();
			const matchesText =
				!needle ||
				[item.number, item.title, item.customer, item.part, item.owner].some((value) =>
					String(value || "")
						.toLocaleLowerCase()
						.includes(needle),
				);
			return matchesText && (!state.severity || item.severity === state.severity);
		})
		.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
	const activeCases = state.cases.filter((item) => item.stage !== "D8");
	const waitingEvidence = state.cases.flatMap((item) =>
		(item.evidence || []).filter((evidence) => evidence.status === "pending").map((evidence) => ({ item, evidence })),
	);
	const waitingHypotheses = state.cases.flatMap((item) =>
		(item.hypotheses || [])
			.filter((hypothesis) => hypothesis.status === "pending" || hypothesis.status === "supported")
			.map((hypothesis) => ({ item, hypothesis })),
	);
	const waitingActions = state.cases.flatMap((item) =>
		(item.actions || []).filter((action) => action.status !== "done").map((action) => ({ item, action })),
	);
	const monthStart = new Date();
	monthStart.setDate(1);
	monthStart.setHours(0, 0, 0, 0);
	const createdThisMonth = state.cases.filter((item) => Date.parse(item.createdAt) >= monthStart.getTime()).length;
	// 前端分页只作用于当前筛选结果，页码越界时回落到最后一页。
	const totalPages = Math.max(1, Math.ceil(visible.length / state.pageSize));
	const page = Math.min(Math.max(1, state.page), totalPages);
	const paged = visible.slice((page - 1) * state.pageSize, page * state.pageSize);
	const formatDate = (value, options) => {
		const date = new Date(value || "");
		return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("zh-CN", options);
	};
	// 只展示服务端记录的 Agent 活动，不把普通案件更新伪装成智能动作。
	const agentActions = state.cases
		.flatMap((item) =>
			(item.activity || [])
				.filter((activity) => activity.text.startsWith("Agent "))
				.map((activity) => ({ item, activity })),
		)
		.sort((a, b) => String(b.activity.at).localeCompare(String(a.activity.at)))
		.slice(0, 4);
	// 待办优先级与时间全部取自案件真实字段，不生成演示条目。
	const priorityLabel = { danger: "高", warning: "中", info: "低" };
	const tasks = [
		...waitingEvidence.slice(0, 3).map(({ item, evidence }) => ({
			item,
			title: `补充证据：${evidence.title || item.title}`,
			tone: "danger",
			view: "evidence",
			when: formatDate(item.updatedAt, { month: "2-digit", day: "2-digit" }),
		})),
		...waitingHypotheses.slice(0, 3).map(({ item, hypothesis }) => ({
			item,
			title: `验证分析：${hypothesis.title}`,
			tone: "warning",
			view: "analysis",
			when: formatDate(item.updatedAt, { month: "2-digit", day: "2-digit" }),
		})),
		...waitingActions.slice(0, 3).map(({ item, action }) => ({
			item,
			title: `跟进措施：${action.title}`,
			tone: "info",
			view: "actions",
			when: formatDate(item.updatedAt, { month: "2-digit", day: "2-digit" }),
		})),
	].slice(0, 4);
	root.innerHTML = `<section class="case-dashboard">
		<header class="dashboard-heading"><div><h1>客诉案件工作台</h1><p>按案件查看证据、分析、措施与报告</p></div><div class="dashboard-actions"><label class="dashboard-search">${icon("search", 16)}<input name="query" type="search" placeholder="搜索案件号 / 客户 / 料号" value="${e(state.query)}" data-filter="query"></label><button class="btn btn-primary" type="button" data-action="new-case">${icon("plus", 16)} 新建案件</button></div></header>
		<div class="case-metrics">
			<div class="metric-card metric-blue"><span class="metric-icon" aria-hidden="true">${icon("activity", 20)}</span><div><span>进行中</span><strong>${activeCases.length}</strong></div><span class="metric-more" aria-hidden="true">${icon("chevronDown", 14)}</span></div>
			<div class="metric-card metric-orange"><span class="metric-icon" aria-hidden="true">${icon("target", 20)}</span><div><span>待决策</span><strong>${waitingHypotheses.length}</strong></div><span class="metric-more" aria-hidden="true">${icon("chevronDown", 14)}</span></div>
			<div class="metric-card metric-green"><span class="metric-icon" aria-hidden="true">${icon("checkCircle", 20)}</span><div><span>已结案</span><strong>${state.cases.filter((item) => item.stage === "D8").length}</strong></div><span class="metric-more" aria-hidden="true">${icon("chevronDown", 14)}</span></div>
			<div class="metric-card metric-red"><span class="metric-icon" aria-hidden="true">${icon("alert", 20)}</span><div><span>证据缺口</span><strong>${waitingEvidence.length}</strong></div><span class="metric-more" aria-hidden="true">${icon("chevronDown", 14)}</span></div>
		</div>
		<div class="dashboard-columns"><div class="dashboard-primary">
			<section class="dashboard-section case-table-section"><div class="case-list-head"><div><h2>全部案件</h2><span class="subtle">${visible.length} 条记录</span></div><label class="dashboard-filter"><span class="visually-hidden">按严重度筛选</span><select data-filter="severity"><option value="">全部严重度</option><option value="critical"${state.severity === "critical" ? " selected" : ""}>严重</option><option value="major"${state.severity === "major" ? " selected" : ""}>主要</option><option value="minor"${state.severity === "minor" ? " selected" : ""}>一般</option></select></label></div>
			${
				visible.length
					? `<div class="table-wrap"><table class="data-table case-table"><thead><tr><th>案件</th><th>客户</th><th>料号 / 批次</th><th>阶段</th><th>严重度</th><th>证据确认度</th><th>负责人</th><th>更新</th></tr></thead><tbody>${paged
							.map((item) => {
								const evidenceCount = (item.evidence || []).length;
								const completeEvidence = (item.evidence || []).filter(
									(evidence) => evidence.status !== "pending",
								).length;
								const evidencePercent = evidenceCount
									? Math.round((completeEvidence / evidenceCount) * 100)
									: 0;
								const quantity = item.quantityTotal ? `${item.quantity}/${item.quantityTotal}` : item.quantity;
								const batchQuantity = [
									item.batch ? `批次 ${item.batch}` : "",
									quantity !== undefined ? `不良 ${quantity} pcs` : "",
								]
									.filter(Boolean)
									.join(" · ");
								return `<tr data-action="open-case" data-id="${e(item.id)}" tabindex="0"><td><strong>${e(item.title || "未命名案件")}</strong><small>${e(item.number || "未编号")}</small></td><td>${e(item.customer || "未填写")}</td><td><strong>${e(item.part || "未填写")}</strong><small>${e(batchQuantity || "批次未记录")}</small></td><td><span class="status-tag">${e(item.stage || "D1")}</span></td><td><span class="severity-tag ${e(item.severity || "major")}">${({ critical: "严重", major: "主要", minor: "一般" })[item.severity] || "主要"}</span></td><td><span class="evidence-meter ${evidencePercent === 100 ? "is-complete" : ""}"><i style="width:${evidencePercent}%"></i></span><span class="evidence-percent">${evidencePercent}%</span></td><td>${e(item.owner || "未分配")}</td><td>${e(formatDate(item.updatedAt, { month: "2-digit", day: "2-digit" }))}</td></tr>`;
							})
							.join("")}</tbody></table></div>`
					: '<div class="empty">当前条件下没有案件。调整筛选条件或新建案件。</div>'
			}
			${
				visible.length
					? `<footer class="table-foot"><span>共 ${visible.length} 条案件</span><div class="pagination"><button class="page-btn" type="button" data-action="page" data-page="${page - 1}"${page <= 1 ? " disabled" : ""} aria-label="上一页">‹</button>${Array.from(
							{ length: totalPages },
							(_, index) =>
								`<button class="page-btn ${index + 1 === page ? "is-current" : ""}" type="button" data-action="page" data-page="${index + 1}"${index + 1 === page ? ' aria-current="page"' : ""}>${index + 1}</button>`,
						).join(
							"",
						)}<button class="page-btn" type="button" data-action="page" data-page="${page + 1}"${page >= totalPages ? " disabled" : ""} aria-label="下一页">›</button><label class="page-size"><span>每页</span><select data-filter="page-size">${[10, 20, 50].map((size) => `<option value="${size}"${state.pageSize === size ? " selected" : ""}>${size}</option>`).join("")}</select><span>条</span></label></div></footer>`
					: ""
			}
			</section>
		</div><aside class="dashboard-rail">
			<section class="dashboard-section rail-panel"><div class="rail-heading"><h2>今日待办<span class="rail-count">${tasks.length}</span></h2><details class="rail-more"><summary aria-label="待办更多操作">${icon("more", 16)}</summary><div class="rail-more-menu"><button type="button" data-action="refresh">刷新数据</button></div></details></div>${tasks.length ? `<ul class="task-list">${tasks.map((task) => `<li><button type="button" data-action="open-case" data-id="${e(task.item.id)}" data-view="${task.view}"><span class="task-check ${task.tone}" aria-hidden="true"></span><span class="task-copy"><strong>${e(task.title)}</strong><span class="task-meta"><span class="priority-tag priority-${task.tone === "danger" ? "high" : task.tone === "warning" ? "medium" : "low"}">${priorityLabel[task.tone]}</span><time>${e(task.when)}</time></span></span></button></li>`).join("")}</ul>` : '<p class="rail-empty">暂无待处理事项</p>'}</section>
			<section class="dashboard-section rail-panel agent-panel"><div class="rail-heading"><h2>Agent 动态<span class="rail-count">${agentActions.length}</span></h2><details class="rail-more"><summary aria-label="Agent 动态更多操作">${icon("more", 16)}</summary><div class="rail-more-menu"><button type="button" data-action="refresh">刷新数据</button></div></details></div>${agentActions.length ? `<ul class="agent-list">${agentActions.map(({ item, activity }) => `<li><button type="button" class="agent-item" data-action="open-case" data-id="${e(item.id)}"><span class="agent-file" aria-hidden="true">${icon("file", 16)}</span><span class="agent-copy"><strong>${e(activity.text)}</strong><small>${e(item.number)} · ${e(formatDate(activity.at, { month: "2-digit", day: "2-digit" }))}</small></span></button></li>`).join("")}</ul><button type="button" class="rail-link" data-action="open-case" data-id="${e(agentActions[0].item.id)}" data-view="dashboard">查看案件动态 ${icon("arrow", 13)}</button>` : '<p class="rail-empty">暂无 Agent 动作记录。完成分析或生成报告后，服务端记录会显示在这里。</p>'}</section>
		</aside></div>
		<section class="dashboard-section dashboard-summary"><div class="summary-title"><span class="summary-bulb" aria-hidden="true">${icon("activity", 17)}</span><h2>案件摘要</h2></div><div class="summary-stat blue"><span class="summary-stat-icon" aria-hidden="true">${icon("file", 14)}</span><span>本月新增案件</span><strong>${createdThisMonth}</strong></div><div class="summary-stat orange"><span class="summary-stat-icon" aria-hidden="true">${icon("alert", 14)}</span><span>待补证据</span><strong>${waitingEvidence.length}</strong></div><div class="summary-stat green"><span class="summary-stat-icon" aria-hidden="true">${icon("shield", 14)}</span><span>未完成措施</span><strong>${waitingActions.length}</strong></div><span class="summary-note">${waitingEvidence.length || waitingActions.length ? "先处理待补证据与未完成措施，再推进闭环。" : "证据已确认，可继续生成客户报告。"}</span><a class="summary-link" href="/cases?view=evidence">查看资料与证据 ${icon("arrow", 14)}</a></section>
	</section>`;
}

function renderGlobalWorkspace() {
	const configs = {
		evidence: {
			title: "资料与证据",
			icon: "fileCheck",
			summary: "按来源检查证据和案件资料。",
		},
		analysis: {
			title: "根因分析",
			icon: "target",
			summary: "查看各案件记录的假设、支持证据与反证。",
		},
		query: {
			title: "数据查询",
			icon: "activity",
			summary: "从案件文件进入记录筛选，并将命中内容加入证据链。",
		},
		actions: {
			title: "措施与闭环",
			icon: "shield",
			summary: "跟进责任、期限、验收依据和验证状态。",
		},
		reports: {
			title: "报告中心",
			icon: "file",
			summary: "继续查看已保存的报告或从案件生成新版本。",
		},
	};
	const config = configs[state.view];
	if (!config) return false;
	breadcrumb.textContent = config.title;
	const query = state.workspaceQuery.trim().toLocaleLowerCase();
	const matches = (...values) =>
		!query ||
		values.some((value) =>
			String(value || "")
				.toLocaleLowerCase()
				.includes(query),
		);
	root.innerHTML = renderGlobalCanvas(config, { query, matches });
	// 重渲染后恢复横向位置，并保证当前选中的案件卡片可见。
	if (state.view === "analysis" || state.view === "actions" || state.view === "evidence") {
		const track = root.querySelector("[data-carousel-track]");
		if (track) {
			const offset =
				state.view === "analysis"
					? state.analysisCarouselOffset
					: state.view === "actions"
						? state.actionsCarouselOffset
						: state.evidenceCarouselOffset;
			track.scrollLeft = offset;
			const card = track.querySelector(".analysis-case-card.is-selected, .analysis-case-tab.is-selected");
			if (card) {
				const trackBox = track.getBoundingClientRect();
				const cardBox = card.getBoundingClientRect();
				if (cardBox.left < trackBox.left) track.scrollLeft -= trackBox.left - cardBox.left + 8;
				else if (cardBox.right > trackBox.right) track.scrollLeft += cardBox.right - trackBox.right + 8;
			}
			track.addEventListener("scroll", syncCaseCarousel, { passive: true });
			syncCaseCarousel();
		}
	}
	if (state.view === "evidence") void loadGlobalEvidenceMedia();
	return true;
}

// 轮播箭头和右缘渐隐只反映真实剩余内容，没有可滚动内容时箭头回退为禁用。
function syncCaseCarousel() {
	const track = root.querySelector("[data-carousel-track]");
	if (!track) return;
	if (state.view === "analysis") state.analysisCarouselOffset = track.scrollLeft;
	else if (state.view === "actions") state.actionsCarouselOffset = track.scrollLeft;
	else if (state.view === "evidence") state.evidenceCarouselOffset = track.scrollLeft;
	const max = track.scrollWidth - track.clientWidth;
	const overflow = max > 2;
	const atStart = track.scrollLeft <= 2;
	const atEnd = track.scrollLeft >= max - 2;
	for (const [direction, disabled] of [
		["prev", !overflow || atStart],
		["next", !overflow || atEnd],
	]) {
		const arrow = root.querySelector(`[data-action="${state.view}-carousel-${direction}"]`);
		if (arrow) arrow.disabled = disabled;
	}
	const shell = track.closest(".analysis-carousel, .compact-case-switcher, .analysis-case-tabs");
	if (shell) {
		shell.classList.toggle("has-more", overflow && !atEnd);
		shell.classList.toggle("is-scrollable", overflow);
	}
}

// 全局导航复用案件数据，但按证据、分析、查询、闭环与报告任务呈现专属画布。
function renderGlobalCanvas(config, context) {
	if (state.view === "evidence") return renderEvidenceWorkbench(config, context);
	if (state.view === "analysis") return renderAnalysisWorkbench(config, context);
	if (state.view === "query") return renderQueryWorkbench(config, context);
	if (state.view === "actions") return renderActionsWorkbench(config, context);
	return renderReportsWorkbench(config, context);
}

function globalHeader(config, count, filterLabel = "搜索当前工作区") {
	return `<header class="global-heading"><div class="global-page-title"><span class="global-title-icon">${icon(config.icon, 22)}</span><div><h1>${config.title}</h1><p>${config.summary}</p></div></div><div class="global-header-tools"><span class="global-total"><strong>${count}</strong> 条记录</span><label class="global-search">${icon("search", 15)}<input type="search" data-filter="workspace" value="${e(state.workspaceQuery)}" placeholder="${filterLabel}"></label></div></header>`;
}

function caseSummary(item) {
	return `${item.customer || "客户未填写"} · ${item.title}`;
}

function evidenceStatusLabel(record) {
	return record.status === "confirmed" ? "已确认" : record.status === "pending" ? "待确认" : "状态未记录";
}

// 按选中证据的页码读取其案件原件图片，不复制到公开静态目录。
async function loadGlobalEvidenceMedia() {
	// 只为当前选中案件的证据读取原件页码，避免跨案加载。
	const evidenceCase =
		state.cases.find((item) => item.id === state.evidenceCaseId) || state.cases.find((item) => item.stage !== "D8");
	const entries = (evidenceCase?.evidence || []).map((record) => ({ item: evidenceCase, record }));
	const selected = entries.find(({ record }) => record.id === state.globalEvidenceId) || entries[0];
	const page = Number(selected?.record.location?.match(/第\s*(\d+)/)?.[1]);
	if (!selected?.record.attachmentId || !Number.isInteger(page) || page < 1) return;
	if (state.globalMediaRecordId === selected.record.id && state.globalMediaPage === page) return;
	state.globalMediaRecordId = selected.record.id;
	state.globalMediaPage = page;
	state.globalMediaImages = [];
	state.globalMediaIndex = 0;
	try {
		const response = await api(
			`/api/cases/${encodeURIComponent(selected.item.id)}/attachments/${encodeURIComponent(selected.record.attachmentId)}/page-media?page=${page}`,
		);
		if (state.globalMediaRecordId !== selected.record.id || state.globalMediaPage !== page) return;
		state.globalMediaImages = response.images || [];
	} catch {
		state.globalMediaImages = [];
	}
	if (state.view === "evidence" && !state.current) renderGlobalWorkspace();
}

function renderEvidenceWorkbench(config, { query, matches }) {
	// 证据工作区按选中案件隔离，只读取该案件的证据切片与原始文件。
	const evidenceCases = state.cases.filter((item) => item.stage !== "D8");
	const evidenceCase = evidenceCases.find((item) => item.id === state.evidenceCaseId) || evidenceCases[0];
	if (evidenceCase) state.evidenceCaseId = evidenceCase.id;
	const items = evidenceCase
		? [
				...(evidenceCase.evidence || []).map((record) => ({ item: evidenceCase, record, type: "evidence" })),
				...(evidenceCase.attachments || []).map((record) => ({
					item: evidenceCase,
					record,
					type: "attachment",
				})),
			]
		: [];
	const visible = items.filter(({ item, record }) =>
		matches(caseSummary(item), record.title, record.source, record.kind, record.name, record.excerpt),
	);
	const selected = visible.find(({ record }) => record.id === state.globalEvidenceId) || visible[0];
	if (selected) state.globalEvidenceId = selected.record.id;
	const timeline = visible
		.map(({ item, record, type }) => {
			const active = selected?.record.id === record.id;
			const title = type === "evidence" ? record.title : record.name;
			const meta = type === "evidence" ? `${record.kind} · ${record.location || "位置未记录"}` : "案件原始文件";
			const origin = type === "evidence" ? record.source || item.title : "";
			const stateLabel =
				type === "evidence"
					? evidenceStatusLabel(record)
					: record.parseStatus === "unsupported"
						? "未解析"
						: record.parseStatus === "parsed"
							? "已解析"
							: "已保存";
			return `<button type="button" class="evidence-timeline-item ${active ? "is-selected" : ""}" data-action="select-global-evidence" data-id="${e(record.id)}" aria-pressed="${active}"><span class="timeline-pin">${icon(type === "evidence" ? "fileCheck" : "file", 14)}</span><span class="timeline-copy"><small>${e(meta)}</small><strong>${e(title)}</strong>${origin ? `<span>${e(origin)}</span>` : ""}</span><span class="timeline-state ${type === "evidence" && record.status === "confirmed" ? "is-confirmed" : ""}">${e(stateLabel)}</span></button>`;
		})
		.join("");
	const record = selected?.record;
	const isEvidence = selected?.type === "evidence";
	const media = isEvidence && state.globalMediaRecordId === record?.id ? state.globalMediaImages : [];
	const currentMedia = media[state.globalMediaIndex] || media[0];
	const hypotheses = isEvidence
		? (selected.item.hypotheses || []).filter((hypothesis) =>
				[...(hypothesis.supportIds || []), ...(hypothesis.counterIds || [])].includes(record.id),
			)
		: [];
	const mediaUrl = (name) =>
		`/api/cases/${encodeURIComponent(selected.item.id)}/attachments/${encodeURIComponent(record.attachmentId)}/page-media/${encodeURIComponent(name)}?page=${state.globalMediaPage}`;
	const imagePreview = currentMedia
		? `<figure class="evidence-page-image"><img src="${mediaUrl(currentMedia)}" alt="${e(record.title)}，原报告第 ${state.globalMediaPage} 页图片"><figcaption>${e(record.source)} · 原报告第 ${state.globalMediaPage} 页</figcaption></figure>${media.length > 1 ? `<div class="evidence-image-strip">${media.map((name, index) => `<button type="button" class="${index === state.globalMediaIndex ? "is-selected" : ""}" data-action="select-global-media" data-index="${index}" aria-label="查看原报告图片 ${index + 1}"><img src="${mediaUrl(name)}" alt=""></button>`).join("")}</div>` : ""}`
		: "";
	const center = record
		? `<section class="evidence-viewer ${currentMedia ? "has-page-media" : ""}"><div class="evidence-viewer-head"><div><span>${icon(isEvidence ? "fileCheck" : "file", 18)}</span><div><strong>${e(isEvidence ? record.title : record.name)}</strong><small>${e(isEvidence ? record.kind : "案件原始文件")} · ${e(record.location || selected.item.title)}</small></div></div><span class="source-status ${isEvidence ? (record.status === "pending" ? "is-pending" : "is-confirmed") : "is-source"}">${e(isEvidence ? evidenceStatusLabel(record) : record.parseStatus === "unsupported" ? "已保存 · 暂不支持解析" : "案件原始文件")}</span></div><div class="evidence-viewer-content">${imagePreview}<div class="evidence-paper"><div class="paper-brand">MK <span>质量记录</span></div><div class="paper-rule"></div><small>${e(record.source || record.name)}　${e(record.location || "来源位置未记录")}</small><h2>${e(isEvidence ? record.title : record.name)}</h2><p>${e(record.excerpt || record.parseNote || "文件已保存在案件资料中，可打开原件核对内容。")}</p><div class="paper-source-foot">${icon("link", 14)}来源保留在案件资料中</div></div></div><div class="evidence-viewer-foot"><span>${icon("file", 14)}${e(selected.item.customer)} · ${e(selected.item.title)}</span><button type="button" data-action="open-case" data-id="${e(selected.item.id)}" data-view="evidence">打开案件证据页 ${icon("arrow", 14)}</button></div></section>`
		: `<div class="global-graphic-empty">${icon("file", 28)}<strong>${query ? "没有匹配的资料" : "暂无资料"}</strong><span>调整搜索条件或从案件中载入资料。</span></div>`;
	const detail = record
		? `<aside class="evidence-inspector"><div class="inspector-head"><span>${icon("fileCheck", 18)}</span><h2>证据详情</h2></div><dl><dt>案件</dt><dd>${e(caseSummary(selected.item))}</dd><dt>类型</dt><dd>${e(isEvidence ? record.kind : "案件附件")}</dd><dt>来源</dt><dd>${e(record.source || record.name)}</dd><dt>位置</dt><dd>${e(record.location || "未记录")}</dd>${isEvidence ? `<dt>状态</dt><dd>${e(evidenceStatusLabel(record))}</dd>` : `<dt>解析</dt><dd>${e(record.parseStatus === "unsupported" ? "暂不支持解析" : record.parseStatus === "parsed" ? "已解析" : "状态未记录")}</dd>`}</dl><div class="inspector-links"><strong>关联假设</strong>${hypotheses.length ? hypotheses.map((hypothesis) => `<div class="inspector-link-row">${icon("target", 15)}<span>${e(hypothesis.title)}</span></div>`).join("") : `<span class="inspector-empty">暂无关联假设</span>`}</div><button class="btn btn-primary inspector-cta" type="button" data-action="open-case${isEvidence ? "-evidence" : ""}" data-id="${e(selected.item.id)}" data-case-id="${e(selected.item.id)}" data-evidence-id="${e(record.id)}" data-view="evidence">${isEvidence ? "查看证据与关联" : "查看案件资料"} ${icon("arrow", 13)}</button></aside>`
		: "";
	// 顶部指标按全部案件汇总，案件列只展示当前选中案件的证据。
	const allEvidence = state.cases.flatMap((item) => item.evidence || []);
	const allAttachments = state.cases.flatMap((item) => item.attachments || []);
	const badges = [
		["tone-blue", "file", "原始文件", allAttachments.length],
		["tone-amber", "fileCheck", "报告切片", allEvidence.length],
		["tone-green", "checkCircle", "已确认", allEvidence.filter((item) => item.status === "confirmed").length],
		["tone-red", "clock", "未解析", allAttachments.filter((item) => item.parseStatus === "unsupported").length],
	]
		.map(
			([tone, symbol, label, value]) =>
				`<span class="analysis-badge ${tone}">${icon(symbol, 10)}${label} <b>${value}</b></span>`,
		)
		.join("");
	const compactHeader = `<header class="global-heading analysis-heading"><div class="analysis-heading-main"><div class="analysis-title-line"><h1>${e(config.title)}</h1><div class="analysis-badges">${badges}</div></div><p>${e(config.summary)}</p></div><div class="global-header-tools"><span class="global-total"><strong>${allEvidence.length + allAttachments.length}</strong> 条记录</span><label class="global-search">${icon("search", 14)}<input type="search" data-filter="workspace" value="${e(state.workspaceQuery)}" placeholder="搜索证据或来源"></label></div></header>`;
	return `<section class="global-workspace view-evidence">${compactHeader}${renderCaseCarousel(evidenceCases, evidenceCase, state.evidenceCasePickerOpen, "evidence", "", "analysis-tabs")}<div class="evidence-workbench"><aside class="evidence-timeline"><div class="workbench-subhead"><div><span>${icon("timeline", 17)}</span><h2 class="evidence-rail-title">证据时间线${evidenceCase ? `<span> · ${e(caseSummary(evidenceCase))}</span>` : ""}</h2></div><small>${visible.length} 项</small></div><div class="evidence-timeline-list">${timeline || `<p class="workbench-empty">${query ? "没有匹配记录" : "尚无证据资料"}</p>`}</div></aside>${center}${detail}</div>${record && hypotheses.length ? `<section class="evidence-relation-strip"><div class="workbench-subhead"><div><span>${icon("link", 17)}</span><h2>证据与假设关联</h2></div><small>${hypotheses.length} 项关联</small></div><div class="evidence-relation-flow">${hypotheses.map((hypothesis) => `<div class="relation-pill"><span>${icon("fileCheck", 15)}证据</span><i></i><strong>${e(hypothesis.title)}</strong><small>${e(hypothesis.confirmationSource ? "原始报告记录结论" : hypothesis.status)}</small></div>`).join("")}</div></section>` : ""}</section>`;
}

// 根因分析与措施闭环共用案件走马灯，选中案件后由各工作区联动自己的下方数据。
function renderCaseCarousel(activeCases, activeCase, pickerOpen, suffix, activeLabel, variant = "cards") {
	const cards = activeCases.map((item) => {
		const active = activeCase?.id === item.id;
		const verified = Boolean(item.closure?.validation);
		return `<button type="button" class="analysis-case-card ${active ? "is-selected" : ""}" data-action="select-global-case-${suffix}" data-id="${e(item.id)}" aria-pressed="${active}"><span class="analysis-case-card-top"><span class="analysis-case-card-icon">${icon("fileCheck", 15)}</span><span class="analysis-case-card-tag">${active ? e(activeLabel) : verified ? "效果已验证" : "待验证"}</span></span><strong class="analysis-case-card-title">${e(caseSummary(item))}</strong><small class="analysis-case-card-number">${e(item.number || "未编号")}</small><span class="analysis-case-card-foot"><span>${e(item.stage || "D1")} · ${e(stageName(item.stage))}</span>${active ? "" : '<span class="analysis-case-card-hint">点击切换</span>'}</span></button>`;
	});
	const carousel = activeCases.length
		? `<div class="analysis-carousel"><button type="button" class="carousel-arrow carousel-arrow-prev" data-action="${suffix}-carousel-prev" aria-label="向前查看更多案件">${icon("arrow", 16)}</button><div class="analysis-case-track" data-carousel-track>${cards.join("")}</div><button type="button" class="carousel-arrow carousel-arrow-next" data-action="${suffix}-carousel-next" aria-label="向后查看更多案件">${icon("arrow", 16)}</button></div>`
		: '<p class="analysis-carousel-empty">暂无进行中的案件</p>';
	// 弹窗始终列出全部进行中案件，数量取自真实案件集合。
	const picker = pickerOpen
		? `<div class="case-modal" role="dialog" aria-modal="true" aria-label="全部进行中案件"><div class="modal-backdrop" data-action="close-${suffix}-case-picker"></div><div class="modal-dialog analysis-picker-dialog"><div class="modal-header"><div><h2>全部进行中案件</h2><span>共 ${activeCases.length} 个</span></div><button type="button" class="icon-btn" data-action="close-${suffix}-case-picker" aria-label="关闭">×</button></div><div class="analysis-picker-list">${activeCases
				.map((item) => {
					const active = activeCase?.id === item.id;
					return `<button type="button" class="analysis-picker-row ${active ? "is-selected" : ""}" data-action="select-global-case-${suffix}" data-id="${e(item.id)}"><span class="analysis-picker-icon">${icon("fileCheck", 16)}</span><span class="analysis-picker-copy"><strong>${e(caseSummary(item))}</strong><small>${e(item.number || "未编号")} · ${e(item.stage || "D1")} ${e(stageName(item.stage))}</small></span><span class="analysis-picker-state">${item.closure?.validation ? "效果已验证" : "效果待验证"}</span>${active ? '<span class="analysis-picker-current">当前案件</span>' : ""}<span class="analysis-picker-go">${icon("arrow", 14)}</span></button>`;
				})
				.join("")}</div></div></div>`
		: "";
	// 根因分析用无卡片单行标签：选中项显示阶段与编号，未选项保持淡灰文本。
	if (variant === "analysis-tabs") {
		const tabs = activeCases
			.map((item) => {
				const active = activeCase?.id === item.id;
				const stage = item.stage || "D1";
				if (active)
					return `<button type="button" class="analysis-case-tab is-selected" data-action="select-global-case-${suffix}" data-id="${e(item.id)}" aria-pressed="true"><i class="analysis-case-dot"></i><strong>${e(caseSummary(item))}</strong><small>当前 ${e(stage)} ${item.closure?.validation ? "效果已验证" : "进行中"} / ${e(item.number || "未编号")}</small></button>`;
				return `<button type="button" class="analysis-case-tab" data-action="select-global-case-${suffix}" data-id="${e(item.id)}" aria-pressed="false"><strong>${e(caseSummary(item))}</strong><small class="analysis-case-number">（${e(item.number || "未编号")}）</small><span class="analysis-case-state">${item.closure?.validation ? "效果已验证" : "待验证"}</span></button>`;
			})
			.join("");
		return `<section class="analysis-case-tabs">${
			activeCases.length
				? `<span class="analysis-case-caption">案件切换（共 ${activeCases.length} 个）：</span><button type="button" class="analysis-case-arrow is-prev" data-action="${suffix}-carousel-prev" aria-label="向前切换案件">${icon("arrow", 12)}</button><div class="analysis-case-tab-track" data-carousel-track>${tabs}</div><button type="button" class="analysis-case-arrow" data-action="${suffix}-carousel-next" aria-label="向后切换案件">${icon("arrow", 12)}</button><button type="button" class="analysis-case-expand" data-action="open-${suffix}-case-picker" aria-expanded="${pickerOpen}">+ 展开（${activeCases.length}）${icon("chevronDown", 11)}</button>`
				: '<span class="analysis-case-caption">暂无进行中的案件</span>'
		}${picker}</section>`;
	}
	// 紧凑模式只保留单行文字标签，用于措施与闭环页的扁平化切换。
	if (variant === "tabs") {
		const tabs = activeCases
			.map((item) => {
				const active = activeCase?.id === item.id;
				return `<button type="button" class="compact-case-tab ${active ? "is-selected" : ""}" data-action="select-global-case-${suffix}" data-id="${e(item.id)}" aria-pressed="${active}"><span>${e(caseSummary(item))}</span>${active ? `<small>${e(activeLabel)}</small>` : ""}</button>`;
			})
			.join("");
		return `<section class="compact-case-switcher">${
			activeCases.length
				? `<span class="compact-case-caption">进行中案件 <b>${activeCases.length}</b></span><button type="button" class="compact-case-arrow is-prev" data-action="${suffix}-carousel-prev" aria-label="向前切换案件">${icon("arrow", 14)}</button><div class="compact-case-track" data-carousel-track>${tabs}</div><button type="button" class="compact-case-arrow" data-action="${suffix}-carousel-next" aria-label="向后切换案件">${icon("arrow", 14)}</button><button type="button" class="compact-case-all" data-action="open-${suffix}-case-picker" aria-expanded="${pickerOpen}">展开全部 ${icon("chevronDown", 12)}</button>`
				: '<span class="compact-case-caption">暂无进行中的案件</span>'
		}${picker}</section>`;
	}
	return `<section class="analysis-case-picker"><div class="analysis-picker-head"><h2>进行中案件 / 项目 <span>（共 ${activeCases.length} 个）</span></h2><button type="button" class="analysis-picker-all" data-action="open-${suffix}-case-picker" aria-expanded="${pickerOpen}">查看所有（${activeCases.length}）${icon("chevronDown", 14)}</button></div>${carousel}${picker}</section>`;
}

function renderAnalysisWorkbench(config, { query, matches }) {
	const stages = ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"];
	// 案件卡片只展示真实存在的进行中案件，数量随服务端数据变化。
	const activeCases = state.cases.filter((item) => item.stage !== "D8");
	const activeCase = activeCases.find((item) => item.id === state.analysisCaseId) || activeCases[0];
	if (activeCase) state.analysisCaseId = activeCase.id;
	// 假设与判别依据只属于当前分析中的案件，切换案件时同步更新。
	const entries = (activeCase?.hypotheses || []).map((hypothesis) => ({ item: activeCase, hypothesis }));
	const visible = entries.filter(({ item, hypothesis }) =>
		matches(caseSummary(item), hypothesis.title, hypothesis.check, hypothesis.rationale),
	);
	const selected = visible.find(({ hypothesis }) => hypothesis.id === state.globalHypothesisId) || visible[0];
	if (selected) state.globalHypothesisId = selected.hypothesis.id;
	const currentStageIndex = stages.indexOf(activeCase?.stage || "D1");
	const stageRail = stages
		.map((stage, index) => {
			// D6 按真实效果验证状态标注，未完成阶段不写成已确认。
			const stateLabel =
				index < currentStageIndex
					? "已完成"
					: index === currentStageIndex
						? stage === "D6"
							? activeCase?.closure?.validation
								? "效果已验证"
								: "效果待验证"
							: "当前阶段"
						: "未开始";
			const mark = index < currentStageIndex ? icon("check", 14) : `<span>${stage}</span>`;
			const validationPending = stage === "D6" && index === currentStageIndex && !activeCase?.closure?.validation;
			return `<div class="analysis-stage-row ${index < currentStageIndex ? "is-past" : ""} ${index === currentStageIndex ? "is-current" : ""} ${validationPending ? "is-validation" : ""}"><span class="analysis-stage-mark">${mark}</span><span><strong>${stage}　${stageName(stage)}</strong><small>${stateLabel}</small></span></div>`;
		})
		.join("");
	const cards = visible
		.map(({ item, hypothesis }) => {
			const active = hypothesis.id === selected?.hypothesis.id;
			const sources = [
				...(hypothesis.supportIds || []).map((id) => ({ id, side: "support" })),
				...(hypothesis.counterIds || []).map((id) => ({ id, side: "counter" })),
			];
			const status = hypothesis.confirmationSource
				? "报告记录结论"
				: { pending: "待验证", supported: "有支持证据", confirmed: "人工已确认", rejected: "已排除" }[
						hypothesis.status
					] || "状态未记录";
			return `<button type="button" class="hypothesis-work-card ${active ? "is-selected" : ""}" data-action="select-global-hypothesis" data-id="${e(hypothesis.id)}" aria-pressed="${active}"><span class="hypothesis-card-top"><span>${icon(hypothesis.category === "escape" ? "shield" : "target", 17)}${hypothesis.category === "escape" ? "流出原因" : "发生原因"}</span><span class="hypothesis-status">${e(status)}</span></span><strong>${e(hypothesis.title)}</strong><span class="hypothesis-evidence-chips">${
				sources.length
					? sources
							.map(({ id, side }) => {
								const source = item.evidence.find((record) => record.id === id);
								return source
									? `<span class="hypothesis-evidence-chip ${side}">${icon(side === "counter" ? "alert" : "fileCheck", 13)}${side === "counter" ? "反证：" : "关联证据："}${e(source.title)}</span>`
									: "";
							})
							.join("")
					: `<span class="hypothesis-unlinked">${icon("clock", 13)}尚未关联证据</span>`
			}</span></button>`;
		})
		.join("");
	const hypothesis = selected?.hypothesis;
	const inspector = selected
		? `<aside class="analysis-inspector"><div class="inspector-head"><span>${icon("target", 18)}</span><h2>判别依据</h2></div><p class="analysis-inspector-case">${e(caseSummary(selected.item))}</p><div class="analysis-check"><span>检查内容</span><strong>${e(hypothesis.check || "尚未记录判别方法")}</strong></div><div class="analysis-check"><span>当前状态</span><strong>${e(hypothesis.confirmationSource ? `原始报告结论 · ${hypothesis.confirmationSource}` : { pending: "待验证", supported: "有证据支持", confirmed: "人工已确认", rejected: "已排除" }[hypothesis.status] || "状态未记录")}</strong></div><button class="btn btn-primary inspector-cta" type="button" data-action="open-case" data-id="${e(selected.item.id)}" data-view="analysis">进入案件分析 ${icon("arrow", 13)}</button></aside>`
		: `<aside class="analysis-inspector">${icon("target", 24)}<strong>${query ? "没有匹配的分析" : "尚无分析假设"}</strong><span>在案件分析中记录假设后，会显示证据和判别依据。</span></aside>`;
	// 指标按全部真实假设汇总，压缩为标题右侧的无边框小徽标。
	const allHypotheses = state.cases.flatMap((item) => item.hypotheses || []);
	const linkedEvidence = allHypotheses.reduce(
		(sum, item) => sum + (item.supportIds || []).length + (item.counterIds || []).length,
		0,
	);
	const badges = [
		["tone-blue", "target", "分析方向", allHypotheses.length],
		["tone-amber", "fileCheck", "报告", allHypotheses.filter((item) => item.confirmationSource).length],
		[
			"tone-green",
			"checkCircle",
			"确认",
			allHypotheses.filter((item) => item.status === "confirmed" && !item.confirmationSource).length,
		],
		[
			"tone-red",
			"clock",
			"待验证",
			allHypotheses.filter((item) => item.status === "pending" || item.status === "supported").length,
		],
		["tone-purple", "link", "已关联证据", linkedEvidence],
	]
		.map(
			([tone, symbol, label, value]) =>
				`<span class="analysis-badge ${tone}">${icon(symbol, 10)}${label} <b>${value}</b></span>`,
		)
		.join("");
	const compactHeader = `<header class="global-heading analysis-heading"><div class="analysis-heading-main"><div class="analysis-title-line"><h1>${e(config.title)}</h1><div class="analysis-badges">${badges}</div></div><p>${e(config.summary)}</p></div><div class="global-header-tools"><span class="global-total"><strong>${allHypotheses.length}</strong> 条记录</span><label class="global-search">${icon("search", 14)}<input type="search" data-filter="workspace" value="${e(state.workspaceQuery)}" placeholder="搜索假设或案件"></label></div></header>`;
	return `<section class="global-workspace view-analysis">${compactHeader}${renderCaseCarousel(activeCases, activeCase, state.analysisCasePickerOpen, "analysis", "", "analysis-tabs")}<div class="analysis-workbench"><aside class="analysis-case-rail"><div class="workbench-subhead"><div><span>${icon("timeline", 17)}</span><h2>8D 处理过程</h2></div><small>${activeCase ? e(activeCase.stage) : "—"}</small></div><div class="analysis-stage-list">${stageRail}</div></aside><section class="analysis-main"><div class="workbench-subhead"><div><span>${icon("target", 17)}</span><h2>假设与证据${activeCase ? `（${e(caseSummary(activeCase))}）` : ""}</h2></div><small>${visible.length} 个分析方向</small></div><div class="hypothesis-work-grid">${cards || `<div class="workbench-empty">${query ? "没有匹配的分析" : "案件尚无已保存的假设"}</div>`}</div></section>${inspector}</div></section>`;
}

function renderQueryWorkbench(config, { query, matches }) {
	const entries = state.cases.flatMap((item) => (item.attachments || []).map((attachment) => ({ item, attachment })));
	const visible = entries.filter(({ item, attachment }) =>
		matches(caseSummary(item), attachment.name, attachment.excerpt),
	);
	const selected = visible.find(({ attachment }) => attachment.id === state.globalAttachmentId) || visible[0];
	if (selected) state.globalAttachmentId = selected.attachment.id;
	const sourceRows = visible
		.map(({ item, attachment }) => {
			const active = selected?.attachment.id === attachment.id;
			const status =
				attachment.parseStatus === "parsed"
					? "已解析"
					: attachment.parseStatus === "unsupported"
						? "暂不支持解析"
						: "解析状态待确认";
			return `<button type="button" class="query-source-option ${active ? "is-selected" : ""}" data-action="select-global-source" data-id="${e(attachment.id)}" aria-pressed="${active}"><span class="query-source-icon">${icon("file", 18)}</span><span class="query-source-copy"><strong>${e(item.customer)} · ${e(item.title)}</strong><small>${e(attachment.name)}</small></span><span class="query-source-state">${e(status)}</span></button>`;
		})
		.join("");
	const attachment = selected?.attachment;
	const item = selected?.item;
	const preview = selected
		? `<section class="query-document-view"><div class="query-document-toolbar"><span>${icon("file", 17)}${e(attachment.name)}</span><span class="source-status ${attachment.parseStatus === "parsed" ? "is-confirmed" : "is-pending"}">${e(attachment.parseStatus === "parsed" ? "已解析" : attachment.parseStatus === "unsupported" ? "暂不支持解析" : "状态待确认")}</span></div><div class="query-document-sheet"><div class="document-file-mark">${icon("file", 26)}</div><small>${e(attachment.type || "案件文件")} · ${e(caseSummary(item))}</small><h2>${e(attachment.name)}</h2><p>${e(attachment.excerpt || attachment.parseNote || "当前文件尚无可查询的结构化记录。")}</p><div class="query-record-summary"><span>${icon("activity", 16)}可查询记录</span><strong>${Array.isArray(attachment.records) ? attachment.records.length : "未解析"}</strong></div></div><div class="query-sheet-foot"><span>${icon("shield", 14)}查询结果确认后才进入证据链</span><button type="button" data-action="open-case" data-id="${e(item.id)}" data-view="query" data-source-id="${e(attachment.id)}">打开查询条件 ${icon("arrow", 14)}</button></div></section>`
		: `<div class="query-document-sheet query-empty-sheet">${icon("file", 28)}<strong>${query ? "没有匹配文件" : "暂无可选文件"}</strong><span>案件载入文件后，可在此查看来源与解析状态。</span></div>`;
	const details = selected
		? `<aside class="query-inspector"><div class="inspector-head"><span>${icon("activity", 18)}</span><h2>数据源状态</h2></div><dl><dt>案件</dt><dd>${e(caseSummary(item))}</dd><dt>文件类型</dt><dd>${e(attachment.type || "未记录")}</dd><dt>解析状态</dt><dd>${e(attachment.parseStatus === "parsed" ? "已解析" : attachment.parseStatus === "unsupported" ? "暂不支持解析" : "状态待确认")}</dd><dt>记录数</dt><dd>${Array.isArray(attachment.records) ? attachment.records.length : "未解析"}</dd></dl>${attachment.parseNote ? `<p class="query-parse-note">${e(attachment.parseNote)}</p>` : ""}<button class="btn btn-primary inspector-cta" type="button" data-action="open-case" data-id="${e(item.id)}" data-view="query" data-source-id="${e(attachment.id)}">进入案件查询</button></aside>`
		: "";
	return `<section class="global-workspace view-query">${globalHeader(config, visible.length, "搜索文件或案件")}<div class="global-kpis">${renderGlobalMetrics()}</div><div class="query-workbench"><aside class="query-source-rail"><div class="workbench-subhead"><div><span>${icon("file", 17)}</span><h2>数据源</h2></div><small>${visible.length} 个文件</small></div><div class="query-source-options">${sourceRows || `<p class="workbench-empty">${query ? "没有匹配文件" : "尚无载入文件"}</p>`}</div></aside>${preview}${details}</div></section>`;
}

function renderActionsWorkbench(config, { query, matches }) {
	const stages = ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"];
	const activeCases = state.cases.filter((item) => item.stage !== "D8");
	const activeCase = activeCases.find((item) => item.id === state.actionsCaseId) || activeCases[0];
	if (activeCase) state.actionsCaseId = activeCase.id;
	// 措施和验收只取当前选中案件，避免跨案措施混排。
	const actions = (activeCase?.actions || []).map((action) => ({ item: activeCase, action }));
	const visible = actions.filter(({ item, action }) =>
		matches(caseSummary(item), action.title, action.owner, action.acceptance),
	);
	const selected = visible.find(({ action }) => action.id === state.globalActionId) || visible[0];
	if (selected) state.globalActionId = selected.action.id;
	// 8D 进度固定单行胶囊，完整展示 D1 到 D8。
	const currentStageIndex = stages.indexOf(activeCase?.stage || "D1");
	const stageTrack = `<div class="closure-stage-track">${stages
		.map((stage, index) => {
			const complete = index < currentStageIndex;
			const current = index === currentStageIndex;
			return `<div class="closure-stage ${complete ? "is-complete" : ""} ${current ? "is-current" : ""}"><span class="closure-stage-dot">${complete ? icon("check", 11) : e(stage)}</span><span class="closure-stage-label"><strong>${e(stage)}</strong><small>${e(stageName(stage))}</small></span></div>`;
		})
		.join("")}</div>`;
	const actionRows = visible
		.map(({ item, action }) => {
			const status =
				{ todo: "待开始", doing: "进行中", verify: "待验证", done: "已完成" }[action.status] || "状态未记录";
			const active = selected?.action.id === action.id;
			return `<button type="button" class="closure-action-row ${active ? "is-selected" : ""}" data-action="select-global-action" data-id="${e(action.id)}" aria-pressed="${active}"><span class="closure-action-icon ${e(action.status)}">${icon(action.status === "done" ? "checkCircle" : action.status === "verify" ? "alert" : "clock", 18)}</span><span class="closure-action-main"><strong>${e(action.title)}</strong><small>${e(caseSummary(item))}</small></span><span class="closure-action-owner">${icon("user", 14)}${e(action.owner || "未分配")}</span><span class="closure-action-due">${icon("clock", 14)}${e(action.due || "未设期限")}</span><span class="closure-action-status">${e(status)}</span></button>`;
		})
		.join("");
	const detail = selected
		? `<aside class="closure-inspector"><div class="inspector-head"><span>${icon("shield", 18)}</span><h2>验收与来源</h2></div><p class="closure-case-name">${e(caseSummary(selected.item))}</p><div class="closure-acceptance"><span>验收依据</span><strong>${e(selected.action.acceptance || "尚未记录验收依据")}</strong></div><div class="closure-acceptance"><span>效果验证</span><strong>${selected.item.closure?.validation ? "已验证" : "未完成验证"}</strong></div><div class="closure-acceptance"><span>来源证据</span><strong>${e(selected.item.evidence.find((record) => record.id === selected.action.sourceEvidenceId)?.title || "未关联来源")}</strong></div><button class="btn btn-primary inspector-cta" type="button" data-action="open-case" data-id="${e(selected.item.id)}" data-view="actions">进入案件闭环</button></aside>`
		: `<aside class="closure-inspector">${icon("shield", 24)}<strong>${query ? "没有匹配措施" : activeCase ? "本案暂无措施记录" : "暂无进行中案件"}</strong><span>在案件闭环中记录措施后，验收依据和来源会显示在这里。</span></aside>`;
	// 指标收缩为标题右侧的内联徽章，数值仍按真实措施状态统计。
	const allActions = state.cases.flatMap((item) => item.actions || []);
	const metric = (status) => allActions.filter((action) => action.status === status).length;
	const compactHeader = `<header class="global-heading action-heading"><div class="global-page-title"><span class="global-title-icon">${icon(config.icon, 22)}</span><div><div class="action-title-line"><h1>${config.title}</h1><div class="inline-metrics"><span class="inline-metric"><i class="is-total"></i>措施记录 <b>${allActions.length}</b></span><span class="inline-metric"><i class="is-todo"></i>待开始 <b>${metric("todo")}</b></span><span class="inline-metric"><i class="is-doing"></i>进行中 <b>${metric("doing")}</b></span><span class="inline-metric"><i class="is-verify"></i>待验证 <b>${metric("verify")}</b></span></div></div><p>${e(config.summary)}</p></div></div><div class="global-header-tools"><label class="global-search">${icon("search", 15)}<input type="search" data-filter="workspace" value="${e(state.workspaceQuery)}" placeholder="搜索措施或案件"></label></div></header>`;
	return `<section class="global-workspace view-actions">${compactHeader}${renderCaseCarousel(activeCases, activeCase, state.actionsCasePickerOpen, "actions", activeCase ? `进行中 / ${e(activeCase.stage)}` : "当前案件", "tabs")}<section class="closure-overview compact-overview"><div class="compact-overview-head"><span class="compact-overview-title">${icon("timeline", 14)}8D 闭环进度</span><small>${activeCase ? `${e(activeCase.customer)} · 当前 ${e(activeCase.stage)}` : "暂无进行中案件"}</small></div>${stageTrack}</section><div class="closure-workbench"><section class="closure-action-list"><div class="workbench-subhead"><div><span>${icon("shield", 17)}</span><h2>措施跟进</h2></div><small>${visible.length} 项</small></div><div class="closure-action-items">${actionRows || `<p class="workbench-empty">${query ? "没有匹配措施" : activeCase ? "本案暂无措施记录" : "暂无进行中案件"}</p>`}</div></section>${detail}</div></section>`;
}

function renderReportsWorkbench(config, { query, matches }) {
	const reports = state.cases.flatMap((item) => (item.reports || []).map((report) => ({ item, report })));
	const visibleReports = reports.filter(({ item, report }) => matches(caseSummary(item), report.title));
	const eligibleCases = state.cases.filter((item) => matches(caseSummary(item)));
	const selected = visibleReports.find(({ report }) => report.id === state.reportId) || visibleReports[0];
	const selectedCase =
		selected?.item || eligibleCases.find((item) => item.id === state.globalReportCaseId) || eligibleCases[0];
	if (selectedCase) state.globalReportCaseId = selectedCase.id;
	const railRows = reports.length
		? visibleReports
				.map(
					({ item, report }) =>
						`<button type="button" class="report-library-item ${selected?.report.id === report.id ? "is-selected" : ""}" data-action="select-global-report" data-id="${e(report.id)}" data-case-id="${e(item.id)}"><span class="report-file-icon">${icon("file", 17)}</span><span><strong>${e(report.title)}</strong><small>${e(item.customer)} · ${e(item.title)}</small><small>${e(new Date(report.createdAt).toLocaleDateString("zh-CN"))} · ${(report.exports || []).map((file) => e(file.format.toUpperCase())).join("、") || "尚无导出"}</small></span></button>`,
				)
				.join("")
		: eligibleCases
				.map(
					(item) =>
						`<button type="button" class="report-library-item ${selectedCase?.id === item.id ? "is-selected" : ""}" data-action="select-global-report-case" data-id="${e(item.id)}"><span class="report-file-icon is-empty">${icon("file", 17)}</span><span><strong>${e(item.title)}</strong><small>${e(item.customer)} · ${e(item.number)}</small><small>尚无已保存报告 · ${e(item.stage)}</small></span></button>`,
				)
				.join("");
	const report = selected?.report;
	const paperCase = selected?.item || selectedCase;
	const paper = report
		? `<article class="report-paper"><header><span>MK　品质工程</span><small>${e(report.caseSnapshot?.number || paperCase.number)}</small></header><h2>${e(report.title)}</h2><p class="report-paper-subtitle">${e(paperCase.customer)}　${e(paperCase.title)}</p>${report.sections.map((section) => `<section><h3>${e(section.title)}</h3><p>${e(section.text || "尚无已保存内容")}</p></section>`).join("")}<footer>生成时间　${e(new Date(report.createdAt).toLocaleString("zh-CN"))}　·　引用 ${report.sources.length} 项来源</footer></article>`
		: paperCase
			? `<article class="report-paper report-paper-draft"><header><span>MK　品质工程</span><small>${e(paperCase.number)}</small></header><h2>8D 客诉处理报告</h2><p class="report-paper-subtitle">${e(paperCase.customer)}　${e(paperCase.title)}</p><section><h3>D2　问题描述</h3><p>${e(paperCase.description || "尚未记录问题描述")}</p><p>料号 ${e(paperCase.part || "未记录")}　批次 ${e(paperCase.batch || "未记录")}</p></section><section><h3>D3　临时围堵</h3><p>${e(paperCase.stageNotes?.containment || "尚无已保存内容")}</p></section><section><h3>D4　根因分析</h3><p>${e(paperCase.stageNotes?.occurrenceCause || "尚无已保存内容")}</p><p>${e(paperCase.stageNotes?.escapeCause || "尚无已保存内容")}</p></section><section><h3>D6　效果验证</h3><p>${e(paperCase.closure?.note || "效果验证尚未完成")}</p></section><footer>内容预览 · 当前阶段 ${e(paperCase.stage)} · 证据 ${paperCase.evidence.length} 项</footer></article>`
			: `<div class="global-graphic-empty">${icon("file", 28)}<strong>${query ? "没有匹配的报告或案件" : "暂无案件"}</strong><span>选择案件后可在案件报告页生成报告。</span></div>`;
	const configPanel = paperCase
		? `<aside class="report-config-rail"><div class="inspector-head"><span>${icon("file", 18)}</span><h2>${report ? "导出与来源" : "报告状态"}</h2></div><dl><dt>案件阶段</dt><dd>${e(paperCase.stage)}</dd><dt>效果验证</dt><dd>${paperCase.closure?.validation ? "已验证" : "未完成"}</dd><dt>证据来源</dt><dd>${report ? report.sources.length : paperCase.evidence.length} 项</dd><dt>导出记录</dt><dd>${report ? (report.exports || []).length : 0} 项</dd></dl>${report ? `<div class="report-export-actions"><button type="button" data-action="open-case" data-id="${e(paperCase.id)}" data-view="reports" data-report-id="${e(report.id)}">打开报告与导出</button></div>` : `<p class="report-not-created">尚未生成报告</p><button class="btn btn-primary inspector-cta" type="button" data-action="open-case" data-id="${e(paperCase.id)}" data-view="reports">进入案件生成报告</button>`}</aside>`
		: "";
	return `<section class="global-workspace view-reports">${globalHeader(config, reports.length, "搜索报告或案件")}<div class="global-kpis">${renderGlobalMetrics()}</div><div class="report-workbench"><aside class="report-library"><div class="workbench-subhead"><div><span>${icon("file", 17)}</span><h2>${reports.length ? "报告历史" : "选择案件"}</h2></div><small>${reports.length || eligibleCases.length} 项</small></div><div class="report-library-list">${railRows || `<p class="workbench-empty">${query ? "没有匹配内容" : "暂无报告"}</p>`}</div></aside><section class="report-canvas">${paper}</section>${configPanel}</div></section>`;
}

function renderGlobalMetrics() {
	if (state.view === "evidence") {
		const evidence = state.cases.flatMap((item) => item.evidence || []);
		const attachments = state.cases.flatMap((item) => item.attachments || []);
		return [
			["证据记录", evidence.length, "fileCheck"],
			["待确认", evidence.filter((item) => item.status === "pending").length, "clock"],
			["案件资料", attachments.length, "file"],
			["来源可追溯", evidence.filter((item) => item.source).length, "link"],
		]
			.map(
				([label, value, symbol]) =>
					`<div class="global-kpi">${icon(symbol, 17)}<span>${label}</span><strong>${value}</strong></div>`,
			)
			.join("");
	}
	if (state.view === "analysis") {
		const hypotheses = state.cases.flatMap((item) => item.hypotheses || []);
		return [
			["分析方向", hypotheses.length, "target"],
			["报告记录结论", hypotheses.filter((item) => item.confirmationSource).length, "fileCheck"],
			[
				"人工已确认",
				hypotheses.filter((item) => item.status === "confirmed" && !item.confirmationSource).length,
				"checkCircle",
			],
			[
				"待验证",
				hypotheses.filter((item) => item.status === "pending" || item.status === "supported").length,
				"clock",
			],
			[
				"已关联证据",
				hypotheses.reduce((sum, item) => sum + (item.supportIds || []).length + (item.counterIds || []).length, 0),
				"link",
			],
		]
			.map(
				([label, value, symbol]) =>
					`<div class="global-kpi">${icon(symbol, 17)}<span>${label}</span><strong>${value}</strong></div>`,
			)
			.join("");
	}
	if (state.view === "query") {
		const attachments = state.cases.flatMap((item) => item.attachments || []);
		return [
			["案件文件", attachments.length, "file"],
			["可解析", attachments.filter((item) => item.parseStatus === "parsed").length, "checkCircle"],
			["暂不支持解析", attachments.filter((item) => item.parseStatus === "unsupported").length, "alert"],
			["已载入记录", attachments.reduce((sum, item) => sum + (item.records?.length || 0), 0), "activity"],
		]
			.map(
				([label, value, symbol]) =>
					`<div class="global-kpi">${icon(symbol, 17)}<span>${label}</span><strong>${value}</strong></div>`,
			)
			.join("");
	}
	if (state.view === "actions") {
		const actions = state.cases.flatMap((item) => item.actions || []);
		return [
			["措施记录", actions.length, "shield"],
			["待开始", actions.filter((item) => item.status === "todo").length, "clock"],
			["进行中", actions.filter((item) => item.status === "doing").length, "activity"],
			["待验证", actions.filter((item) => item.status === "verify").length, "alert"],
		]
			.map(
				([label, value, symbol]) =>
					`<div class="global-kpi">${icon(symbol, 17)}<span>${label}</span><strong>${value}</strong></div>`,
			)
			.join("");
	}
	const reports = state.cases.flatMap((item) => item.reports || []);
	return [
		["已保存报告", reports.length, "fileCheck"],
		["可生成案件", state.cases.length, "file"],
		[
			"PDF 导出",
			reports.reduce((sum, item) => sum + (item.exports || []).filter((file) => file.format === "pdf").length, 0),
			"download",
		],
		[
			"PPT 导出",
			reports.reduce((sum, item) => sum + (item.exports || []).filter((file) => file.format === "pptx").length, 0),
			"download",
		],
	]
		.map(
			([label, value, symbol]) =>
				`<div class="global-kpi">${icon(symbol, 17)}<span>${label}</span><strong>${value}</strong></div>`,
		)
		.join("");
}

function renderKnowledge() {
	breadcrumb.textContent = "知识审核";
	const candidates = state.cases.flatMap((item) =>
		(item.knowledgeCandidates || []).map((candidate) => ({ ...candidate, caseRecord: item })),
	);
	const query = state.knowledgeQuery.trim().toLocaleLowerCase();
	const visible = candidates.filter(
		(candidate) =>
			(!state.knowledgeStatus || candidate.status === state.knowledgeStatus) &&
			[
				candidate.title,
				candidate.content,
				candidate.scope,
				candidate.caseRecord.customer,
				candidate.caseRecord.number,
			]
				.join(" ")
				.toLocaleLowerCase()
				.includes(query),
	);
	root.innerHTML = `<section class="case-dashboard knowledge-workspace"><header class="dashboard-heading"><div><h1>知识审核</h1><p>审核已确认案件中的知识候选，并检索已发布条目。</p></div><label class="dashboard-search">${icon("search", 16)}<input type="search" data-filter="knowledge" value="${e(state.knowledgeQuery)}" placeholder="搜索知识或案件"></label></header><section class="dashboard-section knowledge-section"><div class="case-list-head"><div><h2>候选与已发布知识</h2><span class="subtle">${visible.length} 条</span></div><label class="dashboard-filter"><span class="visually-hidden">筛选审核状态</span><select data-filter="knowledge-status"><option value=""${state.knowledgeStatus === "" ? " selected" : ""}>全部状态</option><option value="pending"${state.knowledgeStatus === "pending" ? " selected" : ""}>待审核</option><option value="published"${state.knowledgeStatus === "published" ? " selected" : ""}>已发布</option><option value="returned"${state.knowledgeStatus === "returned" ? " selected" : ""}>已退回</option></select></label></div><div class="knowledge-list">${
		visible.length
			? visible
					.map(({ caseRecord, ...candidate }) => {
						const tone =
							candidate.status === "published"
								? "success"
								: candidate.status === "returned"
									? "danger"
									: "warning";
						const label =
							candidate.status === "published"
								? "已发布"
								: candidate.status === "returned"
									? "已退回"
									: "待审核";
						const evidence = candidate.evidenceIds
							.map((id) => caseRecord.evidence.find((item) => item.id === id))
							.filter(Boolean);
						return `<article class="knowledge-row"><div class="knowledge-main"><div class="knowledge-heading"><h2>${e(candidate.title)}</h2><span class="status-tag status-${tone}">${label}</span></div><p>${e(candidate.content)}</p><small>适用范围：${e(candidate.scope || "待补充")} · 来源案件：${e(caseRecord.customer)} / ${e(caseRecord.title)}</small><div class="knowledge-sources">${evidence.map((item) => `<button type="button" class="evidence-chip" data-action="open-case-evidence" data-case-id="${e(caseRecord.id)}" data-evidence-id="${e(item.id)}">${e(item.title)} · ${e(item.location)}</button>`).join("")}</div></div><div class="knowledge-actions">${candidate.status === "pending" ? `<button class="btn btn-quiet" data-action="edit-candidate" data-case-id="${e(caseRecord.id)}" data-candidate-id="${e(candidate.id)}">修改</button><button class="btn btn-primary" data-action="review-candidate" data-case-id="${e(caseRecord.id)}" data-candidate-id="${e(candidate.id)}" data-status="published">发布</button><button class="btn btn-quiet" data-action="review-candidate" data-case-id="${e(caseRecord.id)}" data-candidate-id="${e(candidate.id)}" data-status="returned">退回</button>` : ""}</div></article>`;
					})
					.join("")
			: '<div class="empty"><strong>没有匹配的知识</strong><span>从已确认的案件分析创建候选项。</span></div>'
	}</div></section>${state.knowledgeEdit ? `<div class="case-modal" role="dialog" aria-modal="true"><div class="modal-backdrop" data-action="close-knowledge-edit"></div><div class="modal-dialog"><div class="modal-header"><h2>修改知识候选</h2><button type="button" class="icon-btn" data-action="close-knowledge-edit" aria-label="关闭">×</button></div><form class="case-form" data-form="candidate-review"><label class="field-input"><span>标题</span><input name="title" required value="${e(state.knowledgeEdit.candidate.title)}"></label><label class="field-input"><span>内容</span><textarea name="content" rows="6" required>${e(state.knowledgeEdit.candidate.content)}</textarea></label><label class="field-input"><span>适用范围</span><input name="scope" value="${e(state.knowledgeEdit.candidate.scope)}"></label><div class="form-actions"><button class="btn btn-primary" type="submit">保存并发布</button></div></form></div></div>` : ""}</section>`;
}

function render() {
	syncNavigation();
	// 工作台隐藏顶栏，详情页改用一屏双栏壳。
	const caseMain = document.querySelector(".case-main");
	caseMain?.classList.toggle("is-dashboard", !state.error && !state.current && state.view === "dashboard");
	// 详情页需要锁定视口高度，工作台则保持自然滚动。
	caseMain?.classList.toggle("is-case-detail", Boolean(state.current) && !state.error);
	if (state.error) {
		breadcrumb.textContent = "全部案件";
		root.innerHTML = `<div class="case-error"><h1>案件数据无法载入</h1><p>${e(state.error)}</p><button class="btn" data-action="retry">重新载入</button></div>`;
		return;
	}
	if (state.view === "knowledge") {
		renderKnowledge();
		return;
	}
	if (!state.current && renderGlobalWorkspace()) return;
	if (!state.current) {
		renderDashboard();
		return;
	}
	breadcrumb.textContent = state.current.number || "案件详情";
	root.innerHTML =
		renderPanel(state.current, state.tab, state) +
		(state.formHtml || (state.form ? renderCaseForm(state.form, state.current, state.formPayload) : "")) +
		(state.queryOpen && state.tab !== "query" ? renderCaseForm("query", state.current, state) : "");
	const sourceSelect = root.querySelector('form[data-form="query"] select[name="source"]');
	if (sourceSelect) {
		const selected = state.querySource;
		const attachments = state.current.attachments || [];
		sourceSelect.replaceChildren(new Option(attachments.length ? "选择案件文件" : "先载入文件", ""));
		const label = sourceSelect.closest("label")?.querySelector("span");
		if (label) label.textContent = "案件文件";
		for (const attachment of state.current.attachments || []) {
			sourceSelect.add(new Option(attachment.name, attachment.id, false, attachment.id === selected));
		}
		const queryTitle = root.querySelector(".query-panel h2");
		if (queryTitle) queryTitle.textContent = "筛选案件资料";
	}
}

async function refresh(selectedId = state.current?.id) {
	try {
		await loadCases();
		if (selectedId) state.current = await api(`/api/cases/${encodeURIComponent(selectedId)}`);
	} catch (error) {
		state.error = error.message;
	}
	if (!state.current) state.tab = "overview";
	render();
}

function openNewCase() {
	const dialog = document.createElement("dialog");
	dialog.className = "case-dialog";
	dialog.innerHTML =
		'<form method="dialog" data-form="new-case"><header><h2>新建案件</h2><button class="icon-button" type="button" data-action="close-dialog" aria-label="关闭">×</button></header><div class="form-grid">' +
		'<label>案件名称<input name="title" required maxlength="180"></label><label>客户<input name="customer" maxlength="180"></label><label>满坤料号<input name="part" maxlength="180"></label><label>客户料号 / 机型<input name="customerPart" maxlength="300"></label><label>批次<input name="batch" maxlength="100"></label><label>生产日期<input name="productionDate" maxlength="100"></label><label>负责人<input name="owner" maxlength="100"></label>' +
		'<label>严重度<select name="severity"><option value="critical">Critical</option><option value="major" selected>Major</option><option value="minor">Minor</option></select></label><label>当前阶段<select name="stage">' +
		["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]
			.map((stage) => `<option value="${stage}">${stage} ${stageName(stage)}</option>`)
			.join("") +
		"</select></label>" +
		'<label class="span-full">客诉描述<textarea name="description" rows="3" maxlength="4000"></textarea></label><label>规格<input name="spec" maxlength="180"></label><label>实测<input name="measured" maxlength="100"></label><label>不良数量<input name="quantity" type="number" min="0" step="1"></label><label>送检总数<input name="quantityTotal" type="number" min="0" step="1"></label></div><footer><button type="button" class="btn btn-quiet" data-action="close-dialog">取消</button><button class="btn btn-primary" type="submit">创建案件</button></footer></form>';
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});
	dialog.addEventListener("close", () => dialog.remove(), { once: true });
	document.body.append(dialog);
	dialog.showModal();
}

function openForm(name, payload) {
	state.form = name;
	state.formHtml = "";
	state.formPayload = payload || null;
	render();
	root.querySelector("[data-modal]")?.focus();
}

const MAX_UPLOAD_FILES = 50;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

// 读取文件为 base64；服务端接口沿用 JSON 提交，避免额外的 multipart 依赖。
function readFileBase64(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
		reader.onerror = () => reject(new Error("读取文件失败"));
		reader.readAsDataURL(file);
	});
}

// 解析队列在上传期间显示真实进度，完成后统一从服务端重新读取解析结果。
async function uploadEvidenceFiles(fileList) {
	const files = Array.from(fileList || []).filter((file) => file instanceof File);
	if (!files.length || !state.current) return;
	if (files.length > MAX_UPLOAD_FILES) return notify("单次最多上传 50 个文件", true);
	const caseId = state.current.id;
	state.uploading = files.map((file, index) => ({
		id: `upload-${Date.now()}-${index}`,
		name: file.name,
		status: "uploading",
	}));
	render();
	let failed = 0;
	try {
		for (const [index, file] of files.entries()) {
			const item = state.uploading[index];
			if (!item) continue;
			if (file.size > MAX_UPLOAD_BYTES) {
				item.status = "failed";
				failed += 1;
				render();
				continue;
			}
			try {
				const base64 = await readFileBase64(file);
				item.status = "parsing";
				render();
				await api(`/api/cases/${encodeURIComponent(caseId)}/attachments`, {
					method: "POST",
					body: JSON.stringify({ name: file.name, type: file.type, base64 }),
				});
			} catch {
				item.status = "failed";
				failed += 1;
				render();
			}
		}
	} finally {
		state.uploading = [];
		await refresh(caseId);
	}
	const saved = files.length - failed;
	if (!saved) return notify("资料未载入，请检查文件大小后重试", true);
	return notify(
		failed ? `已载入 ${saved} 份资料，${failed} 份失败` : `已载入 ${saved} 份资料，已完成解析`,
		failed > 0,
	);
}

// 已解析资料一键入链后保持“待确认”；无法解析的资料先打开确认表单由人工核对。
async function ingestAttachment(attachmentId) {
	const record = state.current;
	const attachment = (record?.attachments || []).find((item) => item.id === attachmentId);
	if (!record || !attachment) return notify("资料不存在，请刷新后重试", true);
	const prefill = {
		title: attachment.name.replace(/\.[^.]+$/, "").slice(0, 80),
		kind: attachmentKind(attachment.name),
		source: attachment.name,
		location: attachment.location || "",
		excerpt: String(attachment.excerpt || "").slice(0, 4000),
		attachmentId: attachment.id,
	};
	if (attachment.parseStatus !== "parsed") return openForm("evidence", prefill);
	setBusy(true);
	try {
		const evidence = {
			id: newId(),
			...prefill,
			status: "pending",
			strength: "A",
			date: "",
		};
		await api(`/api/cases/${encodeURIComponent(record.id)}`, {
			method: "PATCH",
			body: JSON.stringify({ evidence: [...(record.evidence || []), evidence] }),
		});
		await refresh(record.id);
		return notify("已加入证据链，待确认");
	} finally {
		setBusy(false);
	}
}

function newId() {
	if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
	// 普通 HTTP 页面仍可使用 getRandomValues 生成 UUID v4。
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function inputValues(form) {
	return Object.fromEntries(new FormData(form).entries());
}

async function submit(form) {
	const values = inputValues(form);
	if (form.dataset.form === "new-case") {
		if (values.quantity === "") delete values.quantity;
		else if (values.quantity !== undefined) values.quantity = Number(values.quantity);
		if (values.quantityTotal === "") delete values.quantityTotal;
		else if (values.quantityTotal !== undefined) values.quantityTotal = Number(values.quantityTotal);
		const created = await api("/api/cases", {
			method: "POST",
			body: JSON.stringify(values),
		});
		form.closest("dialog").close();
		state.current = created;
		// 创建后同步路由，避免页面内容与侧边栏高亮使用两份不同的导航状态。
		setRoute("dashboard", created.id);
		await refresh(created.id);
		return notify("案件已创建");
	}
	if (form.dataset.form === "candidate-review") {
		const candidate = state.knowledgeEdit;
		if (!candidate) throw new Error("知识候选已不存在");
		await reviewKnowledgeCandidate(candidate.caseId, candidate.candidate.id, "published", values);
		state.knowledgeEdit = null;
		return renderKnowledge();
	}
	const endpoint = `/api/cases/${encodeURIComponent(state.current.id)}`;
	if (form.dataset.form === "case") {
		if (values.quantity === "") delete values.quantity;
		else values.quantity = Number(values.quantity);
		if (values.quantityTotal === "") delete values.quantityTotal;
		else if (values.quantityTotal !== undefined) values.quantityTotal = Number(values.quantityTotal);
		await api(endpoint, { method: "PATCH", body: JSON.stringify(values) });
		state.form = "";
		await refresh(state.current.id);
		return notify("案件资料已保存");
	}
	if (form.dataset.form === "evidence") {
		const evidence = {
			id: newId(),
			...values,
			...(state.formPayload?.attachmentId ? { attachmentId: state.formPayload.attachmentId } : {}),
			status: values.status || "pending",
			date: values.date ? new Date(values.date).toISOString() : "",
		};
		await api(endpoint, {
			method: "PATCH",
			body: JSON.stringify({ evidence: [...(state.current.evidence || []), evidence] }),
		});
		state.form = "";
		state.selectedEvidence = evidence.id;
		state.evidenceMode = "detail";
		state.tab = "evidence";
		await refresh(state.current.id);
		return notify("证据已加入案件");
	}
	if (form.dataset.form === "hypothesis") {
		const existing = state.current.hypotheses || [];
		const id = state.formPayload?.id;
		const hypothesis = {
			...(existing.find((item) => item.id === id) || {}),
			...values,
			id: id || newId(),
			status: existing.find((item) => item.id === id)?.status || "pending",
			supportIds: existing.find((item) => item.id === id)?.supportIds || [],
			counterIds: existing.find((item) => item.id === id)?.counterIds || [],
		};
		const hypotheses = id ? existing.map((item) => (item.id === id ? hypothesis : item)) : [...existing, hypothesis];
		await api(endpoint, { method: "PATCH", body: JSON.stringify({ hypotheses }) });
		state.form = "";
		await refresh(state.current.id);
		return notify("分析方向已保存");
	}
	if (form.dataset.form === "action") {
		const existing = state.current.actions || [];
		const id = state.formPayload?.id;
		const action = { ...(existing.find((item) => item.id === id) || {}), ...values, id: id || newId() };
		const actions = id ? existing.map((item) => (item.id === id ? action : item)) : [...existing, action];
		await api(endpoint, { method: "PATCH", body: JSON.stringify({ actions }) });
		state.form = "";
		await refresh(state.current.id);
		return notify("措施已保存");
	}
	if (form.dataset.form === "cause") {
		await api(endpoint, {
			method: "PATCH",
			body: JSON.stringify({
				stageNotes: {
					...(state.current.stageNotes || {}),
					occurrenceCause: values.occurrenceCause,
					escapeCause: values.escapeCause,
				},
			}),
		});
		state.form = "";
		await refresh(state.current.id);
		return notify("原因记录已保存");
	}
	if (form.dataset.form === "closure") {
		const closed =
			form.elements.validation.checked && form.elements.prevention.checked && form.elements.reportIssued.checked;
		const closure = {
			status: closed ? "closed" : "open",
			validation: form.elements.validation.checked,
			prevention: form.elements.prevention.checked,
			reportIssued: form.elements.reportIssued.checked,
			note: values.note || "",
			closedAt: closed ? new Date().toISOString() : null,
		};
		await api(endpoint, { method: "PATCH", body: JSON.stringify({ closure, ...(closed ? { stage: "D8" } : {}) }) });
		state.form = "";
		await refresh(state.current.id);
		return notify(closed ? "案件已结案" : "结案检查已保存");
	}
	if (form.dataset.form === "query") {
		const source = state.current.attachments?.find((item) => item.id === values.source);
		if (!source) throw new Error("请选择案件内的文件");
		const from = values.from ? Date.parse(values.from) : -Infinity;
		const to = values.to ? Date.parse(values.to) : Infinity;
		if (from > to) throw new Error("开始时间不能晚于结束时间");
		const hasTimeFilter = Boolean(values.from || values.to);
		const term = (values.term || "").trim().toLocaleLowerCase();
		state.querySource = source.id;
		state.querySourceName = source.name;
		state.queryTerm = values.term || "";
		state.queryFrom = values.from || "";
		state.queryTo = values.to || "";
		state.queryExecuted = true;
		state.queryResults = (source.records || []).filter((record) => {
			const timestamp = Date.parse(record.timestamp || record.date || "");
			const matchesTime = !hasTimeFilter || (Number.isFinite(timestamp) && timestamp >= from && timestamp <= to);
			return (
				(!term ||
					String(record.text || "")
						.toLocaleLowerCase()
						.includes(term)) &&
				matchesTime
			);
		});
		return render();
	}
	if (form.dataset.form === "report") {
		const sections = [
			"D1 组建团队",
			"D2 问题描述",
			"D3 临时围堵",
			"D4 根因分析",
			"D5 纠正措施",
			"D6 效果验证",
			"D7 预防再发",
			"D8 结案",
		].map((title, index) => ({
			title,
			text: values[`section_${index}`] || "",
		}));
		const sources =
			values.includeSources === "no"
				? []
				: (state.current.evidence || [])
						.filter((item) => item.status !== "pending")
						.map(({ id, title, source, location }) => ({ id, title, source, location }));
		const report = {
			id: newId(),
			title: values.title,
			createdAt: new Date().toISOString(),
			status: "已保存",
			sections,
			sources,
			caseSnapshot: {
				number: state.current.number,
				title: state.current.title,
				customer: state.current.customer,
				part: state.current.part,
				customerPart: state.current.customerPart || "",
				batch: state.current.batch || "",
				productionDate: state.current.productionDate || "",
				productionDateStatus: state.current.productionDateStatus || "confirmed",
				stage: state.current.stage,
				closure: structuredClone(state.current.closure || {}),
			},
		};
		await api(endpoint, {
			method: "PATCH",
			body: JSON.stringify({ reports: [...(state.current.reports || []), report] }),
		});
		state.reportId = report.id;
		state.form = "";
		await refresh(state.current.id);
		setRoute("reports", state.current.id);
		render();
		return notify("报告已保存");
	}
}

function setBusy(value) {
	state.busy = value;
	root.setAttribute("aria-busy", String(value));
}

async function addQueryEvidence(index) {
	const result = state.queryResults?.[index];
	if (!result) throw new Error("查询结果已变化，请重新执行查询");
	const source = state.current.attachments?.find((item) => item.id === state.querySource);
	if (!source) throw new Error("来源文件不存在");
	const evidence = {
		id: newId(),
		title: String(result.text || "").slice(0, 120),
		kind: source.kind || "文件记录",
		source: source.name,
		location: (source.location || "") + (result.line ? ` · 第 ${result.line} 行` : ""),
		date: result.timestamp || result.date || "",
		excerpt: String(result.text || ""),
		attachmentId: source.id,
		strength: "A",
		status: "pending",
		querySnapshot: {
			sourceAttachmentId: source.id,
			sourceName: source.name,
			filters: { keyword: state.queryTerm, from: state.queryFrom, to: state.queryTo },
			row: result.line ?? null,
		},
	};
	await api(`/api/cases/${encodeURIComponent(state.current.id)}`, {
		method: "PATCH",
		body: JSON.stringify({ evidence: [...(state.current.evidence || []), evidence] }),
	});
	state.selectedEvidence = evidence.id;
	// 证据入链后跳转到证据页签，同时更新路由，保持高亮与内容一致。
	setRoute("evidence", state.current.id);
	await refresh(state.current.id);
	notify("证据已加入案件");
}

async function confirmEvidence(evidenceId) {
	const evidence = state.current.evidence.map((item) =>
		item.id === evidenceId ? { ...item, status: "confirmed", confirmedAt: new Date().toISOString() } : item,
	);
	await api(`/api/cases/${encodeURIComponent(state.current.id)}`, {
		method: "PATCH",
		body: JSON.stringify({ evidence }),
	});
	await refresh(state.current.id);
	notify("证据已确认");
}

async function createKnowledgeCandidate(hypothesisId) {
	const hypothesis = state.current.hypotheses.find((item) => item.id === hypothesisId);
	if (!hypothesis || hypothesis.status !== "confirmed") throw new Error("请先确认分析结论");
	if (!hypothesis.supportIds.length) throw new Error("请先关联支持证据");
	if (
		hypothesis.supportIds.some(
			(id) => !state.current.evidence.some((item) => item.id === id && item.status === "confirmed"),
		)
	)
		throw new Error("请先确认支持证据");
	const candidates = state.current.knowledgeCandidates || [];
	if (candidates.some((item) => item.title === hypothesis.title && item.status !== "returned"))
		throw new Error("该分析结论已有知识候选");
	const candidate = {
		id: newId(),
		title: hypothesis.title,
		content: `${hypothesis.rationale}\n判别方法：${hypothesis.check}`,
		scope: [state.current.customer, state.current.part].filter(Boolean).join(" / "),
		evidenceIds: hypothesis.supportIds,
		status: "pending",
		createdAt: new Date().toISOString(),
	};
	await api(`/api/cases/${encodeURIComponent(state.current.id)}`, {
		method: "PATCH",
		body: JSON.stringify({ knowledgeCandidates: [...candidates, candidate] }),
	});
	await loadCases();
	setRoute("knowledge", null);
	render();
	notify("知识候选已送审");
}

async function reviewKnowledgeCandidate(caseId, candidateId, status, changes = {}) {
	const record = await api(`/api/cases/${encodeURIComponent(caseId)}`);
	const candidates = (record.knowledgeCandidates || []).map((item) =>
		item.id === candidateId ? { ...item, ...changes, status } : item,
	);
	await api(`/api/cases/${encodeURIComponent(caseId)}`, {
		method: "PATCH",
		body: JSON.stringify({ knowledgeCandidates: candidates }),
	});
	await loadCases();
	renderKnowledge();
	notify(status === "published" ? "知识已发布" : "候选已退回");
}

async function downloadReport(reportId, format) {
	const response = await fetch(
		`/api/cases/${encodeURIComponent(state.current.id)}/reports/${encodeURIComponent(reportId)}/export?format=${encodeURIComponent(format)}`,
		{ credentials: "same-origin" },
	);
	if (!response.ok) {
		const result = await response.json().catch(() => null);
		throw new Error(result?.error?.message || "报告导出失败，请重试");
	}
	const blob = await response.blob();
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	const report = state.current.reports.find((item) => item.id === reportId);
	link.download = `${String(report?.title || "客诉报告")
		.replace(/[<>:"/\\|?*\r\n]/g, "_")
		.slice(0, 100)}.${format}`;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	await refresh(state.current.id);
	notify(`已导出 ${format.toUpperCase()}`);
}

function openLinkForm(evidenceId) {
	const options = (state.current.hypotheses || [])
		.map((item) => `<option value="${e(item.id)}">${e(item.title)}</option>`)
		.join("");
	state.form = "link";
	state.formHtml = `<div class="case-modal" role="dialog" aria-modal="true"><div class="modal-backdrop" data-action="close-form"></div><div class="modal-dialog"><div class="modal-header"><h2>关联假设</h2><button class="icon-btn" data-action="close-form" type="button" aria-label="关闭">×</button></div><form data-form="link"><div class="form-grid"><label class="field-input"><span>假设</span><select name="hypothesis" required>${options}</select></label><label class="field-input"><span>关系</span><select name="side"><option value="supportIds">支持证据</option><option value="counterIds">反证</option></select></label></div><div class="form-actions"><button class="btn btn-primary" type="submit">保存关联</button></div></form></div></div>`;
	state.formEvidence = evidenceId;
	render();
}

function openCauseForm() {
	state.form = "cause";
	const html = `<div class="case-modal" role="dialog" aria-modal="true"><div class="modal-backdrop" data-action="close-form"></div><div class="modal-dialog"><div class="modal-header"><h2>记录原因分析</h2><button class="icon-btn" data-action="close-form" type="button" aria-label="关闭">×</button></div><form class="case-form" data-form="cause"><div class="form-grid"><label class="field-input"><span>发生原因</span><textarea name="occurrenceCause" rows="3">${e(state.current.stageNotes?.occurrenceCause || "")}</textarea></label><label class="field-input"><span>流出原因</span><textarea name="escapeCause" rows="3">${e(state.current.stageNotes?.escapeCause || "")}</textarea></label></div><div class="form-actions"><button type="submit" class="btn btn-primary">保存记录</button></div></form></div></div>`;
	state.formHtml = html;
	render();
}

async function openAttachment(id) {
	const attachment = state.current.attachments?.find((item) => item.id === id);
	if (!attachment) throw new Error("文件不存在");
	const url = `/api/cases/${encodeURIComponent(state.current.id)}/attachments/${encodeURIComponent(id)}`;
	window.open(url, "_blank", "noopener");
}

root.addEventListener("input", (event) => {
	if (event.target.dataset.filter === "workspace") {
		const start = event.target.selectionStart;
		state.workspaceQuery = event.target.value;
		renderGlobalWorkspace();
		const next = root.querySelector('[data-filter="workspace"]');
		next.focus();
		next.setSelectionRange(start, start);
		return;
	}
	if (event.target.dataset.filter === "knowledge") {
		const start = event.target.selectionStart;
		state.knowledgeQuery = event.target.value;
		renderKnowledge();
		const next = root.querySelector('[data-filter="knowledge"]');
		next.focus();
		next.setSelectionRange(start, start);
		return;
	}
	if (event.target.dataset.filter !== "query") return;
	const start = event.target.selectionStart;
	state.query = event.target.value;
	state.page = 1;
	renderDashboard();
	const next = root.querySelector('[data-filter="query"]');
	next.focus();
	next.setSelectionRange(start, start);
});
root.addEventListener("change", (event) => {
	if (event.target.dataset.filter === "knowledge-status") {
		state.knowledgeStatus = event.target.value;
		renderKnowledge();
		return;
	}
	if (event.target.dataset.filter === "page-size") {
		state.pageSize = Number(event.target.value) || 10;
		state.page = 1;
		renderDashboard();
		return;
	}
	if (event.target.dataset.filter === "severity") {
		state.severity = event.target.value;
		state.page = 1;
		renderDashboard();
	}
});
root.addEventListener("keydown", (event) => {
	if (!["Enter", " "].includes(event.key) || !event.target.matches("tr[data-action]")) return;
	event.preventDefault();
	event.target.click();
});
document.addEventListener("submit", async (event) => {
	const form = event.target.closest("form[data-form]");
	if (!form) return;
	event.preventDefault();
	try {
		if (form.dataset.form === "new-case" || form.dataset.form === "case") await submit(form);
		else if (form.dataset.form === "link") {
			const values = inputValues(form);
			const hypotheses = state.current.hypotheses.map((item) =>
				item.id === values.hypothesis
					? { ...item, [values.side]: [...new Set([...(item[values.side] || []), state.formEvidence])] }
					: item,
			);
			await api(`/api/cases/${encodeURIComponent(state.current.id)}`, {
				method: "PATCH",
				body: JSON.stringify({ hypotheses }),
			});
			state.form = "";
			await refresh(state.current.id);
			notify("证据关联已保存");
		} else await submit(form);
	} catch (error) {
		notify(error.message || "操作失败", true);
	}
});
document.addEventListener("click", (event) => {
	const closeButton = event.target.closest('[data-action="close-dialog"]');
	if (closeButton) closeButton.closest("dialog")?.close();
});
root.addEventListener("click", async (event) => {
	const actionNode = event.target.closest("[data-action]");
	if (!actionNode) return;
	const { action, id } = actionNode.dataset;
	try {
		if (action === "new-case") return openNewCase();
		if (action === "page") {
			const next = Number(actionNode.dataset.page);
			if (!Number.isFinite(next)) return;
			state.page = next;
			return renderDashboard();
		}
		if (action === "close-dialog") return actionNode.closest("dialog")?.close();
		if (action === "select-global-evidence") {
			state.globalEvidenceId = id;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-media") {
			state.globalMediaIndex = Number(actionNode.dataset.index) || 0;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-hypothesis") {
			const owner = state.cases.find((item) => (item.hypotheses || []).some((entry) => entry.id === id));
			if (owner) state.analysisCaseId = owner.id;
			state.globalHypothesisId = id;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-case-evidence") {
			const target = state.cases.find((item) => item.id === id);
			state.evidenceCaseId = id;
			state.globalEvidenceId = target?.evidence?.[0]?.id || target?.attachments?.[0]?.id || "";
			state.evidenceCasePickerOpen = false;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-case-analysis") {
			const target = state.cases.find((item) => item.id === id);
			state.analysisCaseId = id;
			state.globalHypothesisId = target?.hypotheses?.[0]?.id || "";
			state.analysisCasePickerOpen = false;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-case-actions") {
			const target = state.cases.find((item) => item.id === id);
			state.actionsCaseId = id;
			state.globalActionId = target?.actions?.[0]?.id || "";
			state.actionsCasePickerOpen = false;
			return renderGlobalWorkspace();
		}
		if (
			action === "open-analysis-case-picker" ||
			action === "open-actions-case-picker" ||
			action === "open-evidence-case-picker"
		) {
			if (action.includes("analysis")) state.analysisCasePickerOpen = true;
			else if (action.includes("actions")) state.actionsCasePickerOpen = true;
			else state.evidenceCasePickerOpen = true;
			return renderGlobalWorkspace();
		}
		if (
			action === "close-analysis-case-picker" ||
			action === "close-actions-case-picker" ||
			action === "close-evidence-case-picker"
		) {
			if (action.includes("analysis")) state.analysisCasePickerOpen = false;
			else if (action.includes("actions")) state.actionsCasePickerOpen = false;
			else state.evidenceCasePickerOpen = false;
			return renderGlobalWorkspace();
		}
		if (action.endsWith("-carousel-prev") || action.endsWith("-carousel-next")) {
			const track = root.querySelector("[data-carousel-track]");
			if (!track) return;
			// 每次翻动约 80% 可视宽度，保留上一屏的一列作为位置参照。
			const step = Math.max(220, Math.round(track.clientWidth * 0.8));
			track.scrollBy({ left: action.endsWith("-carousel-next") ? step : -step, behavior: "smooth" });
			return;
		}
		if (action === "select-global-source") {
			state.globalAttachmentId = id;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-action") {
			state.globalActionId = id;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-report") {
			state.reportId = id;
			state.globalReportCaseId = actionNode.dataset.caseId;
			return renderGlobalWorkspace();
		}
		if (action === "select-global-report-case") {
			state.globalReportCaseId = id;
			return renderGlobalWorkspace();
		}
		if (action === "open-case") {
			state.current = await api(
				`/api/cases/${encodeURIComponent(id || actionNode.closest("[data-id]")?.dataset.id)}`,
			);
			const view = actionNode.dataset.view || "dashboard";
			if (view === "query" && actionNode.dataset.sourceId) state.querySource = actionNode.dataset.sourceId;
			if (view === "reports" && actionNode.dataset.reportId) state.reportId = actionNode.dataset.reportId;
			setRoute(view, state.current.id);
			state.queryResults = null;
			state.queryExecuted = false;
			state.form = "";
			state.formHtml = "";
			state.queryOpen = false;
			state.activityExpanded = false;
			state.evidenceMode = "intake";
			state.uploading = [];
			render();
			return;
		}
		if (action === "back-list") {
			state.current = null;
			state.error = "";
			setRoute("dashboard", null);
			return render();
		}
		if (action === "refresh" || action === "retry") return refresh(state.current?.id);
		if (action === "toggle-activity") {
			// 右栏动态默认只显示三条，展开后在同一位置浏览更多记录。
			state.activityExpanded = !state.activityExpanded;
			return render();
		}
		if (action === "change-tab") {
			const view = actionNode.dataset.tab === "overview" ? "dashboard" : actionNode.dataset.tab;
			setRoute(view, state.current.id);
			state.selectedEvidence = null;
			state.evidenceMode = "intake";
			return render();
		}
		if (action === "set-stage") {
			await api(`/api/cases/${encodeURIComponent(state.current.id)}`, {
				method: "PATCH",
				body: JSON.stringify({ stage: actionNode.dataset.stage }),
			});
			await refresh(state.current.id);
			return notify("案件阶段已更新");
		}
		if (action === "open-case-form") return openForm("case");
		if (action === "open-evidence-form") return openForm("evidence");
		if (action === "open-hypothesis-form") {
			const hypothesis = state.current.hypotheses.find((item) => item.id === actionNode.dataset.hypothesisId);
			state.formPayload = hypothesis || null;
			return openForm("hypothesis", hypothesis);
		}
		if (action === "open-action-form") {
			const item = state.current.actions.find((candidate) => candidate.id === actionNode.dataset.actionId);
			state.formPayload = item || null;
			return openForm("action", item);
		}
		if (action === "open-query-form") {
			// 一屏布局下不再向下追加查询表单，直接进入“数据查询”页签。
			state.queryOpen = false;
			setRoute("query", state.current.id);
			return render();
		}
		if (action === "open-report-form") return openForm("report");
		if (action === "open-closure-form") return openForm("closure");
		if (action === "open-cause-form") return openCauseForm();
		if (action === "open-link-evidence-form") return openLinkForm(actionNode.dataset.evidenceId);
		if (action === "pick-upload") {
			const input = root.querySelector("[data-upload-input]");
			if (!input) return;
			input.accept = actionNode.dataset.accept || input.accept;
			input.click();
			return;
		}
		if (action === "sync-evidence") {
			await refresh(state.current.id);
			return notify("已同步最新资料");
		}
		if (action === "back-to-intake") {
			state.evidenceMode = "intake";
			return render();
		}
		if (action === "show-attachment-evidence") {
			const attachmentId = actionNode.dataset.attachmentId;
			const item = (state.current.evidence || []).find((evidence) => evidence.attachmentId === attachmentId);
			if (!item) return notify("该资料还没有关联证据", true);
			state.selectedEvidence = item.id;
			state.evidenceMode = "detail";
			return render();
		}
		if (action === "ingest-attachment") return ingestAttachment(actionNode.dataset.attachmentId);
		if (action === "close-form") {
			state.form = "";
			state.formHtml = "";
			return render();
		}
		if (action === "close-query-form") {
			setRoute("evidence", state.current.id);
			return render();
		}
		if (action === "select-evidence") {
			state.selectedEvidence = actionNode.dataset.evidenceId;
			state.evidenceMode = "detail";
			return render();
		}
		if (action === "copy-source") {
			const value = actionNode.dataset.copy || "";
			try {
				await navigator.clipboard.writeText(value);
				notify("来源文件名已复制");
			} catch {
				notify("复制失败，请手动选择文件名", true);
			}
			return;
		}
		if (action === "select-report") {
			// 空值代表切回实时草稿，保存版本仍从服务端记录中选择。
			state.reportId = actionNode.dataset.reportId || null;
			return render();
		}
		if (action === "jump-report") {
			// 在预览画布内滚动定位，避免整页滚动破坏一屏布局。
			const canvas = root.querySelector("[data-report-canvas]");
			const target = root.querySelector(`#report-sec-${actionNode.dataset.section}`);
			if (canvas && target) {
				const top = target.getBoundingClientRect().top - canvas.getBoundingClientRect().top + canvas.scrollTop - 8;
				canvas.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
			}
			for (const item of root.querySelectorAll(".report-toc-item")) {
				const active = item === actionNode;
				item.classList.toggle("is-active", active);
				if (active) item.setAttribute("aria-current", "step");
				else item.removeAttribute("aria-current");
			}
			return;
		}
		if (action === "toggle-report-tags") {
			state.hideInternal = !state.hideInternal;
			actionNode.classList.toggle("is-on", state.hideInternal);
			actionNode.setAttribute("aria-checked", String(state.hideInternal));
			root.querySelector("[data-report-paper]")?.classList.toggle("hide-internal", state.hideInternal);
			return;
		}
		if (action === "export-report") {
			if (!actionNode.dataset.reportId) return notify("请先生成并保存报告版本", true);
			return downloadReport(actionNode.dataset.reportId, actionNode.dataset.format);
		}
		if (action === "view-attachment") return openAttachment(actionNode.dataset.attachmentId);
		if (action === "confirm-evidence") return confirmEvidence(actionNode.dataset.evidenceId);
		if (action === "create-knowledge-candidate") return createKnowledgeCandidate(actionNode.dataset.hypothesisId);
		if (action === "review-candidate")
			return reviewKnowledgeCandidate(
				actionNode.dataset.caseId,
				actionNode.dataset.candidateId,
				actionNode.dataset.status,
			);
		if (action === "edit-candidate") {
			const record = await api(`/api/cases/${encodeURIComponent(actionNode.dataset.caseId)}`);
			state.knowledgeEdit = {
				caseId: record.id,
				candidate: record.knowledgeCandidates.find((item) => item.id === actionNode.dataset.candidateId),
			};
			if (!state.knowledgeEdit.candidate) throw new Error("知识候选已不存在");
			return renderKnowledge();
		}
		if (action === "close-knowledge-edit") {
			state.knowledgeEdit = null;
			return renderKnowledge();
		}
		if (action === "open-case-evidence") {
			state.current = await api(`/api/cases/${encodeURIComponent(actionNode.dataset.caseId)}`);
			state.selectedEvidence = actionNode.dataset.evidenceId;
			setRoute("evidence", state.current.id);
			return render();
		}
		if (action === "run-query") return actionNode.closest("form")?.requestSubmit();
		if (action === "save-query-evidence") return await addQueryEvidence(Number(actionNode.dataset.resultIndex));
		if (action === "analyze-case") {
			setBusy(true);
			try {
				state.current = await api(`/api/cases/${encodeURIComponent(state.current.id)}/analyze`, {
					method: "POST",
					body: JSON.stringify({}),
				});
				render();
			} finally {
				setBusy(false);
			}
			return notify("分析建议已更新");
		}
		if (action === "confirm-hypothesis") {
			const hypothesisId = actionNode.dataset.hypothesisId;
			const hypotheses = state.current.hypotheses.map((item) =>
				item.id === hypothesisId ? { ...item, status: "confirmed" } : item,
			);
			await api(`/api/cases/${encodeURIComponent(state.current.id)}`, {
				method: "PATCH",
				body: JSON.stringify({ hypotheses }),
			});
			await refresh(state.current.id);
			return notify("根因确认已保存");
		}
		if (action === "delete-case") {
			if (!confirm("删除该案件及其附件？此操作不可撤销。")) return;
			await api(`/api/cases/${encodeURIComponent(state.current.id)}`, { method: "DELETE" });
			state.current = null;
			await refresh();
			return notify("案件已删除");
		}
	} catch (error) {
		notify(error.message || "操作失败", true);
	}
});

root.addEventListener("change", async (event) => {
	const input = event.target instanceof Element ? event.target.closest("[data-upload-input]") : null;
	if (!input) return;
	const files = Array.from(input.files || []);
	input.value = "";
	await uploadEvidenceFiles(files);
});

// 拖拽区只在资料录入面板存在；拖动进入时高亮，离开或放下后恢复。
let dragZone = null;
root.addEventListener("dragover", (event) => {
	const zone = event.target instanceof Element ? event.target.closest("[data-dropzone]") : null;
	if (!zone) return;
	event.preventDefault();
	if (dragZone !== zone) {
		dragZone?.classList.remove("is-dragging");
		dragZone = zone;
		zone.classList.add("is-dragging");
	}
});
root.addEventListener("dragleave", (event) => {
	const zone = event.target instanceof Element ? event.target.closest("[data-dropzone]") : null;
	if (!zone || zone !== dragZone) return;
	if (event.relatedTarget instanceof Node && zone.contains(event.relatedTarget)) return;
	zone.classList.remove("is-dragging");
	dragZone = null;
});
root.addEventListener("drop", async (event) => {
	const zone = event.target instanceof Element ? event.target.closest("[data-dropzone]") : null;
	if (!zone) return;
	event.preventDefault();
	zone.classList.remove("is-dragging");
	dragZone = null;
	await uploadEvidenceFiles(event.dataTransfer?.files);
});

async function bootstrap() {
	const params = new URLSearchParams(window.location.search);
	const requestedView = params.get("view") || "dashboard";
	state.view = requestedView in viewTabs || requestedView === "knowledge" ? requestedView : "dashboard";
	state.tab = viewTabs[state.view] || "overview";
	state.queryOpen = state.view === "query";
	state.current = null;
	await refresh(params.get("caseId") || undefined);
}

window.addEventListener("popstate", () => void bootstrap());
void bootstrap();
