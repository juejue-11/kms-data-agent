import {
	attachmentKind,
	e,
	icon,
	renderCaseForm,
	renderPanel,
	reportChecks,
	reportPaper,
	reportTocItems,
} from "./panels.js";

// 页面状态只缓存当前视图，案件本身始终从同一个所有者隔离的服务端接口读取。
const root = document.getElementById("case-app");
const breadcrumb = document.getElementById("case-breadcrumb-current");
const breadcrumbRoot = document.getElementById("case-breadcrumb-root");
const breadcrumbSep = document.getElementById("case-breadcrumb-sep");
const toastNode = document.getElementById("case-toast");
const workspaceToggle = document.getElementById("case-workspace-toggle");
const workspaceSidebar = document.getElementById("case-sidebar");
const workspaceClose = document.getElementById("case-workspace-close");
const workspaceBackdrop = document.getElementById("case-workspace-backdrop");
const workspaceMain = workspaceToggle.closest("main");
const narrowScreen = matchMedia("(max-width: 760px)");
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
	dashboardQueueFilter: "",
	page: 1,
	pageSize: 10,
	busy: false,
	selectedEvidence: null,
	evidenceMode: "intake",
	uploading: [],
	queryResults: null,
	queryExecuted: false,
	queryStatus: "",
	queryTotal: 0,
	queryTruncated: false,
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
	queryCaseId: "",
	queryCasePickerOpen: false,
	queryCarouselOffset: 0,
	queryAttachmentId: "",
	queryKeyword: "",
	queryFilter: "d4",
	actionsCaseId: "",
	actionsCasePickerOpen: false,
	actionsCarouselOffset: 0,
	reportsCasePickerOpen: false,
	reportsCarouselOffset: 0,
	globalReportForm: false,
	knowledgeEdit: null,
	form: "",
	error: "",
};
let toastTimer;
let globalQuery;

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
		link.href = `/cases${params.size ? `?${params}` : ""}`;
	}
}

function setWorkspaceOpen(open, restoreFocus = false) {
	workspaceToggle.setAttribute("aria-expanded", String(open));
	workspaceSidebar.classList.toggle("is-open", open);
	workspaceSidebar.inert = narrowScreen.matches && !open;
	workspaceMain.inert = open;
	workspaceBackdrop.hidden = !open;
	if (open) workspaceClose.focus();
	else if (restoreFocus) workspaceToggle.focus();
}

workspaceToggle.addEventListener("click", () => setWorkspaceOpen(true));
workspaceClose.addEventListener("click", () => setWorkspaceOpen(false, true));
workspaceBackdrop.addEventListener("click", () => setWorkspaceOpen(false, true));
narrowScreen.addEventListener("change", () => setWorkspaceOpen(false));
setWorkspaceOpen(false);
document.getElementById("sidebar-new-case").addEventListener("click", () => {
	if (narrowScreen.matches) setWorkspaceOpen(false, true);
	openNewCase();
});
document.addEventListener("keydown", (event) => {
	if (event.key !== "Escape" || workspaceToggle.getAttribute("aria-expanded") !== "true") return;
	setWorkspaceOpen(false, true);
});

function setRoute(view, caseId = state.current?.id, evidenceId) {
	state.view = view;
	state.tab = viewTabs[view] || "overview";
	state.queryOpen = view === "query";
	const params = new URLSearchParams();
	if (view !== "dashboard") params.set("view", view);
	if (caseId && viewTabs[view]) params.set("caseId", caseId);
	if (view === "evidence" && evidenceId) params.set("evidenceId", evidenceId);
	history.pushState({}, "", `/cases${params.size ? `?${params}` : ""}`);
	window.PcbModuleNavigation.syncLocation();
}

async function api(path, options = {}) {
	const response = await fetch(path, {
		...options,
		credentials: "same-origin",
		headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
	});
	const value = response.status === 204 ? null : await response.json().catch(() => null);
	if (!response.ok) {
		if (value?.error?.code === "UNAUTHENTICATED")
			throw new Error("访问身份验证失败，请使用原来的访问地址，或联系管理员恢复访问。");
		throw new Error(value?.error?.message || "请求失败，请重试。");
	}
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

const severityRank = { critical: 0, major: 1, minor: 2 };

function taskDueTime(value) {
	const date = String(value || "");
	// 只有日期的期限按当地当天结束计算，避免当天一早就显示逾期。
	const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T23:59:59.999` : date);
	return Number.isFinite(timestamp) ? timestamp : null;
}

function taskMatches(task, filter) {
	if (filter === "pending-evidence") return task.kind === "evidence";
	if (filter === "verification") return task.kind === "verification" || task.status === "verify";
	if (filter === "overdue") return task.overdue;
	if (filter === "undated") return task.dueTime === null;
	if (filter === "upcoming") return task.dueTime !== null && !task.overdue;
	return true;
}

function caseTasks(item, now = Date.now()) {
	const tasks = [];
	for (const evidence of item.evidence || []) {
		if (evidence.status !== "pending") continue;
		tasks.push({
			kind: "evidence",
			title: `确认证据：${evidence.title || item.title}`,
			owner: evidence.owner || "",
			due: "",
			status: "pending",
			view: "evidence",
		});
	}
	for (const hypothesis of item.hypotheses || []) {
		if (!["pending", "supported"].includes(hypothesis.status)) continue;
		tasks.push({
			kind: "verification",
			title: `验证分析：${hypothesis.title}`,
			owner: hypothesis.owner || "",
			due: "",
			status: hypothesis.status,
			view: "analysis",
		});
	}
	for (const action of item.actions || []) {
		if (action.status === "done") continue;
		tasks.push({
			kind: "action",
			title: action.title,
			owner: action.owner || "",
			due: action.due || "",
			status: action.status,
			view: "actions",
		});
	}
	// D6 没有单独措施时，仍以案件真实阶段提示效果验证，期限保持为空。
	if (
		item.stage === "D6" &&
		item.closure?.validation !== true &&
		!tasks.some((task) => task.kind === "action" && task.status === "verify")
	) {
		tasks.push({
			kind: "verification",
			title: "完成效果验证",
			owner: "",
			due: "",
			status: "verify",
			view: "actions",
		});
	}
	return tasks.map((task) => {
		const dueTime = taskDueTime(task.due);
		return {
			...task,
			item,
			dueTime,
			overdue: dueTime !== null && dueTime < now,
			severityOrder: severityRank[item.severity] ?? 9,
		};
	});
}

function compareTasks(first, second) {
	if (first.overdue !== second.overdue) return first.overdue ? -1 : 1;
	if (first.severityOrder !== second.severityOrder) return first.severityOrder - second.severityOrder;
	if (first.dueTime === null && second.dueTime !== null) return 1;
	if (first.dueTime !== null && second.dueTime === null) return -1;
	if (first.dueTime !== null && second.dueTime !== null && first.dueTime !== second.dueTime)
		return first.dueTime - second.dueTime;
	return first.title.localeCompare(second.title, "zh-CN");
}

async function loadCases() {
	state.cases = await api("/api/cases");
	state.error = "";
	state.current = state.current ? state.cases.find((item) => item.id === state.current.id) || null : null;
}

function renderQueueRow(item, task) {
	const stage = item.stage || "D1";
	const severity = { critical: "严重", major: "主要", minor: "一般" }[item.severity];
	const evidence = item.evidence || [];
	const confirmed = evidence.filter((entry) => entry.status !== "pending").length;
	const evidencePercent = evidence.length ? Math.round((confirmed / evidence.length) * 100) : 0;
	const quantity = item.quantityTotal ? `${item.quantity}/${item.quantityTotal}` : item.quantity;
	const defectDetails = [
		item.customer,
		item.measured && `实测 ${item.measured}`,
		quantity != null && `不良 ${quantity} 件`,
	]
		.filter(Boolean)
		.join(" · ");
	const identifiers = [item.number, item.part, item.batch && `批次 ${item.batch}`].filter(Boolean).join(" · ");
	const caseUrl = `/cases?caseId=${encodeURIComponent(item.id)}`;
	const taskUrl = task && `${caseUrl}&view=${encodeURIComponent(task.view)}`;
	const dueDate = task?.dueTime == null ? "" : new Date(task.dueTime).toLocaleDateString("sv-SE");
	const updated = new Date(item.updatedAt);
	const updatedLabel = Number.isFinite(updated.getTime())
		? updated.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
		: "";
	let taskStatus = "待开始";
	if (task?.kind === "evidence") taskStatus = "待补证据";
	else if (task && taskMatches(task, "verification")) taskStatus = "待验证";
	else if (task?.status === "doing") taskStatus = "进行中";
	return `<tr role="row" data-action="open-case" data-id="${e(item.id)}">
		<td role="cell" class="queue-defect">
			<a href="${e(caseUrl)}" class="queue-case-link">${e(item.title || "未命名案件")}</a>
			${defectDetails ? `<small>${e(defectDetails)}</small>` : ""}
			${identifiers ? `<small class="queue-identifiers">${e(identifiers)}</small>` : ""}
		</td>
		<td role="cell" class="queue-stage">${e(stage)} ${e(stageName(stage))}
			${severity ? `<small class="${item.severity === "critical" ? "queue-critical" : ""}">${severity}</small>` : ""}
		</td>
		<td role="cell" class="queue-case-owner">
			<span class="queue-mobile-label">案件负责人 </span>${e(item.owner || "未分配")}
			<small class="queue-evidence">证据确认 ${evidencePercent}%</small>
			${updatedLabel ? `<small class="queue-updated">更新 ${e(updatedLabel)}</small>` : ""}
		</td>
		<td role="cell" class="queue-next-task">
			${task ? `<a href="${e(taskUrl)}" class="queue-task-link">${e(task.title)}</a><small>${taskStatus}</small>` : item.stage === "D8" ? "已结案" : "暂无待办"}
		</td>
		<td role="cell" class="queue-task-owner"><span class="queue-mobile-label">待办责任人 </span>${e(task ? task.owner || "未分配" : "—")}</td>
		<td role="cell" class="queue-task-due${task?.overdue ? " is-overdue" : ""}">
			<span class="queue-mobile-label">待办期限 </span>${dueDate ? `<time datetime="${e(dueDate)}">${e(dueDate)}</time>` : task ? "未设期限" : "—"}
			${task?.overdue ? '<small class="queue-overdue">已逾期</small>' : ""}
		</td>
	</tr>`;
}

function renderDashboard() {
	breadcrumb.textContent = "全部案件";
	const needle = state.query.trim().toLocaleLowerCase();
	const cases = state.cases.filter(
		(item) =>
			(!state.severity || item.severity === state.severity) &&
			(!needle ||
				[item.number, item.title, item.customer, item.part, item.owner].some((value) =>
					String(value || "")
						.toLocaleLowerCase()
						.includes(needle),
				)),
	);
	const now = Date.now();
	const allTasks = cases.flatMap((item) => caseTasks(item, now)).sort(compareTasks);
	const filter = state.dashboardQueueFilter;
	const filteredTasks = allTasks.filter((task) => taskMatches(task, filter));
	const nextByCase = new Map();
	const casePriority = new Map();
	for (const task of filteredTasks) {
		if (nextByCase.has(task.item.id)) continue;
		casePriority.set(task.item.id, nextByCase.size);
		nextByCase.set(task.item.id, task);
	}
	// 待办入口列出每项匹配任务，确保同案的多条待办都可查看。
	const taskMode = ["overdue", "undated", "upcoming"].includes(filter);
	const rows = taskMode
		? filteredTasks.map((task) => ({ item: task.item, task }))
		: cases
				.filter((item) => !filter || nextByCase.has(item.id))
				.sort((first, second) => {
					const order = (casePriority.get(first.id) ?? Infinity) - (casePriority.get(second.id) ?? Infinity);
					return order || String(second.updatedAt).localeCompare(String(first.updatedAt));
				})
				.map((item) => ({ item, task: nextByCase.get(item.id) }));
	const totalPages = Math.max(1, Math.ceil(rows.length / state.pageSize));
	const page = Math.min(Math.max(1, state.page), totalPages);
	const paged = rows.slice((page - 1) * state.pageSize, page * state.pageSize);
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

	const queueFilters = [
		{ value: "", label: "全部", count: cases.length },
		...[
			["pending-evidence", "待补证据"],
			["verification", "待验证"],
		].map(([value, label]) => ({
			value,
			label,
			count: new Set(allTasks.filter((task) => taskMatches(task, value)).map((task) => task.item.id)).size,
		})),
	];
	const priorityFilters = [
		["overdue", "已逾期"],
		["upcoming", "期限内"],
		["undated", "未设期限"],
	].map(([value, label]) => ({
		value,
		label,
		count: allTasks.filter((task) => taskMatches(task, value)).length,
	}));
	const renderFilter = ({ value, label, count }) =>
		`<button type="button" class="queue-filter-button" data-action="queue-filter" data-filter="${value}" aria-pressed="${filter === value}">${label} <span>${count}</span></button>`;
	root.innerHTML = `<section class="case-dashboard">
		<header class="dashboard-heading pcb-page-bar">
			<h1 class="pcb-page-title">客诉案件工作台</h1>
			<div class="dashboard-actions">
				<label class="dashboard-search">${icon("search", 16)}<input name="query" type="text" inputmode="search" aria-label="搜索案件" placeholder="搜索案件号 / 客户 / 料号" value="${e(state.query)}" data-filter="query"></label>
				<button class="btn pcb-primary-action dashboard-new-case" type="button" data-action="new-case">${icon("plus", 16)} 新建案件</button>
			</div>
		</header>
		<div class="dashboard-columns">
			<section class="dashboard-section case-table-section" aria-label="案件队列">
				<div class="case-list-head">
					<div class="dashboard-queue-filters" role="group" aria-label="案件筛选">${queueFilters.map(renderFilter).join("")}</div>
					<label class="dashboard-filter">
						<span class="visually-hidden">按严重度筛选</span>
						<select data-filter="severity">
							<option value="">全部严重度</option>
							${[
								["critical", "严重"],
								["major", "主要"],
								["minor", "一般"],
							]
								.map(
									([value, label]) =>
										`<option value="${value}"${state.severity === value ? " selected" : ""}>${label}</option>`,
								)
								.join("")}
						</select>
					</label>
				</div>
				${taskMode ? `<h2 class="queue-task-heading">${priorityFilters.find((entry) => entry.value === filter).label}待办</h2>` : ""}
				${
					rows.length
						? `<table class="data-table case-table" role="table">
					<colgroup><col class="queue-defect-col"><col class="queue-stage-col"><col class="queue-owner-col"><col><col class="queue-task-owner-col"><col class="queue-due-col"></colgroup>
					<thead role="rowgroup"><tr role="row">
						<th role="columnheader" scope="col">缺陷</th><th role="columnheader" scope="col">当前阶段</th><th role="columnheader" scope="col">案件负责人</th>
						<th role="columnheader" scope="col">${taskMode ? "待办事项" : "下一步"}</th><th role="columnheader" scope="col">待办责任人</th><th role="columnheader" scope="col">待办期限</th>
					</tr></thead>
					<tbody role="rowgroup">${paged.map(({ item, task }) => renderQueueRow(item, task)).join("")}</tbody>
				</table>`
						: '<div class="empty">当前筛选无结果</div>'
				}
				${
					rows.length
						? `<footer class="table-foot"><span>共 ${rows.length} 条${taskMode ? "待办" : "案件"}</span><div class="pagination"><button class="page-btn" type="button" data-action="page" data-page="${page - 1}"${page <= 1 ? " disabled" : ""} aria-label="上一页">‹</button>${Array.from(
								{ length: totalPages },
								(_, index) =>
									`<button class="page-btn ${index + 1 === page ? "is-current" : ""}" type="button" data-action="page" data-page="${index + 1}"${index + 1 === page ? ' aria-current="page"' : ""}>${index + 1}</button>`,
							).join(
								"",
							)}<button class="page-btn" type="button" data-action="page" data-page="${page + 1}"${page >= totalPages ? " disabled" : ""} aria-label="下一页">›</button><label class="page-size"><span>每页</span><select data-filter="page-size">${[10, 20, 50].map((size) => `<option value="${size}"${state.pageSize === size ? " selected" : ""}>${size}</option>`).join("")}</select><span>条</span></label></div></footer>`
						: ""
				}
			</section>
			<aside class="dashboard-rail">
				<section class="dashboard-section rail-panel priority-panel">
					<div class="rail-heading"><h2>优先待办</h2><button type="button" class="rail-refresh" data-action="refresh">刷新</button></div>
					<div class="priority-filters" role="group" aria-label="按待办期限筛选">${priorityFilters.map(renderFilter).join("")}</div>
				</section>
				${agentActions.length ? `<section class="dashboard-section rail-panel agent-panel"><div class="rail-heading"><h2>Agent 动态<span class="rail-count">${agentActions.length}</span></h2><details class="rail-more"><summary aria-label="Agent 动态更多操作">${icon("more", 16)}</summary><div class="rail-more-menu"><button type="button" data-action="refresh">刷新数据</button></div></details></div><ul class="agent-list">${agentActions.map(({ item, activity }) => `<li><button type="button" class="agent-item" data-action="open-case" data-id="${e(item.id)}"><span class="agent-file" aria-hidden="true">${icon("file", 16)}</span><span class="agent-copy"><strong>${e(activity.text)}</strong><small>${e(item.number)} · ${e(formatDate(activity.at, { month: "2-digit", day: "2-digit" }))}</small></span></button></li>`).join("")}</ul><button type="button" class="rail-link" data-action="open-case" data-id="${e(agentActions[0].item.id)}" data-view="dashboard">查看案件动态 ${icon("arrow", 13)}</button></section>` : ""}
			</aside>
		</div>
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
	if (
		state.view === "analysis" ||
		state.view === "actions" ||
		state.view === "evidence" ||
		state.view === "query" ||
		state.view === "reports"
	) {
		const track = root.querySelector("[data-carousel-track]");
		if (track) {
			const offset =
				state.view === "analysis"
					? state.analysisCarouselOffset
					: state.view === "actions"
						? state.actionsCarouselOffset
						: state.view === "evidence"
							? state.evidenceCarouselOffset
							: state.view === "reports"
								? state.reportsCarouselOffset
								: state.queryCarouselOffset;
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
	else if (state.view === "reports") state.reportsCarouselOffset = track.scrollLeft;
	else if (state.view === "query") state.queryCarouselOffset = track.scrollLeft;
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

const QUERY_STAGE_LABELS = {
	D1: "D1 组建团队",
	D2: "D2 问题描述",
	D3: "D3 临时围堵",
	D4: "D4 根本原因",
	D5: "D5 纠正措施",
	D6: "D6 效果验证",
	D7: "D7 预防再发",
	D8: "D8 结案",
};

// 文件类型和扩展名都从真实文件名推导，界面不再展示原始 MIME 字符串。
function attachmentTypeLabel(attachment) {
	const name = String(attachment?.name || "").toLocaleLowerCase();
	if (/\.pptx?$/.test(name)) return "PPTX 演示文稿";
	if (/\.(xlsx|xlsm|xls|csv)$/.test(name)) return "Excel 表格";
	if (/\.pdf$/.test(name)) return "PDF 文档";
	if (/\.docx?$/.test(name)) return "Word 文档";
	if (/\.(png|jpe?g|webp|bmp)$/.test(name)) return "图片";
	return "案件文件";
}

function attachmentExtension(attachment) {
	const match = String(attachment?.name || "").match(/(\.[a-z0-9]+)$/i);
	return match ? match[1].toLocaleLowerCase() : "";
}

// 长哈希文件名保留头尾，确保扩展名和可辨识片段都可见。
function shortFileName(name, max = 26) {
	const value = String(name || "");
	if (value.length <= max) return value;
	const dot = value.lastIndexOf(".");
	const ext = dot > 0 ? value.slice(dot) : "";
	const stem = dot > 0 ? value.slice(0, dot) : value;
	const head = Math.max(6, Math.ceil((max - ext.length - 1) * 0.6));
	const tail = Math.max(4, max - ext.length - 1 - head);
	return `${stem.slice(0, head)}…${stem.slice(-tail)}${ext}`;
}

// 只识别记录开头带 D1-D8 标题的切片，避免把正文中的偶然提及当成阶段。
function queryStageOf(text) {
	const match = String(text || "").match(/^\s*(D[1-8])\b/);
	return match ? QUERY_STAGE_LABELS[match[1]] || "" : "";
}

function queryPageRange(location) {
	const match = String(location || "").match(/第\s*(\d+)(?:\s*[–—\-~至]\s*(\d+))?\s*页/);
	if (!match) return null;
	const start = Number(match[1]);
	const end = Number(match[2] || match[1]);
	if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
	return [Math.min(start, end), Math.max(start, end)];
}

// 已入链页码来自真实证据：优先使用查询快照行号，其次解析证据位置中的页码范围。
function linkedRecordLines(item, attachment) {
	const lines = new Set();
	for (const evidence of item?.evidence || []) {
		const snapshot = evidence.querySnapshot;
		if (snapshot?.sourceAttachmentId === attachment.id && Number.isFinite(Number(snapshot.row))) {
			lines.add(Number(snapshot.row));
		}
		if (evidence.attachmentId && evidence.attachmentId !== attachment.id) continue;
		if (!evidence.attachmentId && !snapshot) continue;
		const range = queryPageRange(evidence.location);
		if (!range) continue;
		for (let line = range[0]; line <= range[1]; line++) lines.add(line);
	}
	return lines;
}

function highlightQueryText(text, keyword) {
	const source = String(text || "");
	const term = String(keyword || "").trim();
	if (!term) return e(source);
	const lower = source.toLocaleLowerCase();
	const target = term.toLocaleLowerCase();
	let cursor = 0;
	let output = "";
	while (cursor < source.length) {
		const index = lower.indexOf(target, cursor);
		if (index < 0) {
			output += e(source.slice(cursor));
			break;
		}
		output += `${e(source.slice(cursor, index))}<mark>${e(source.slice(index, index + term.length))}</mark>`;
		cursor = index + term.length;
	}
	return output;
}

// 原始解析文本可能使用小写能量单位，展示层统一空格和大小写。
function normalizeEnergyUnits(text) {
	return String(text || "")
		.replace(/\s+/g, " ")
		.replace(/(\d)\s*mj\b/gi, "$1 mJ")
		.trim();
}

function queryHitLabel(text, keyword) {
	const source = String(text || "");
	const term = String(keyword || "").trim();
	if (!term || !source.toLocaleLowerCase().includes(term.toLocaleLowerCase())) return "";
	const measurement = source.match(/(\d+(?:\.\d+)?\s*(?:mJ|mj|毫焦))/);
	return `命中: ${measurement ? normalizeEnergyUnits(measurement[1]) : term}`;
}

function renderQueryWorkbench() {
	// 多项目切换只使用真实进行中案件，文件与记录全部来自当前选中案件。
	const cases = state.cases.filter((item) => item.stage !== "D8");
	const activeCase = cases.find((item) => item.id === state.queryCaseId) || cases[0];
	if (activeCase) state.queryCaseId = activeCase.id;
	const attachments = activeCase?.attachments || [];
	const attachment = attachments.find((item) => item.id === state.queryAttachmentId) || attachments[0];
	if (attachment) state.queryAttachmentId = attachment.id;
	const records = Array.isArray(attachment?.records) ? attachment.records : [];
	const linkedLines = activeCase && attachment ? linkedRecordLines(activeCase, attachment) : new Set();
	const linkedCount = records.filter((record) => linkedLines.has(Number(record.line))).length;
	const d4Records = records.filter((record) => queryStageOf(record.text) === "D4 根本原因");
	const pendingRecords = records.filter((record) => !linkedLines.has(Number(record.line)));
	const parsedCount = attachments.filter((item) => item.parseStatus === "parsed").length;
	const unsupportedCount = attachments.filter((item) => item.parseStatus === "unsupported").length;
	const recordTotal = attachments.reduce(
		(sum, item) => sum + (Array.isArray(item.records) ? item.records.length : 0),
		0,
	);
	const keyword = state.queryKeyword.trim();
	const matchKey = keyword && activeCase && attachment ? JSON.stringify([activeCase.id, attachment.id, keyword]) : "";
	if (matchKey && globalQuery?.key !== matchKey) {
		clearTimeout(globalQuery?.timer);
		const query = { key: matchKey, results: [], status: "running" };
		globalQuery = query;
		query.timer = setTimeout(async () => {
			try {
				const response = await api(`/api/cases/${encodeURIComponent(activeCase.id)}/query`, {
					method: "POST",
					body: JSON.stringify({ attachmentId: attachment.id, term: keyword, limit: 100 }),
				});
				query.status = response.status;
				query.results = response.results.map((hit) => ({
					line: hit.row,
					timestamp: hit.businessTime,
					text: hit.text,
				}));
			} catch {
				query.status = "failed";
			}
			if (query === globalQuery && state.view === "query" && !state.current) {
				// 只重绘结果，保留用户正在编辑的关键词与光标位置。
				const input = document.activeElement?.matches('[data-filter="query-keyword"]')
					? document.activeElement
					: null;
				const scope = input?.dataset.scope;
				const caret = input?.selectionStart;
				renderGlobalWorkspace();
				const next = scope ? root.querySelector(`[data-filter="query-keyword"][data-scope="${scope}"]`) : null;
				next?.focus();
				if (next && caret != null) next.setSelectionRange(caret, caret);
			}
		}, 200);
	}
	const matched = matchKey ? globalQuery.results : records;
	const visibleRecords = matched
		.filter((record) => {
			if (state.queryFilter === "d4") return queryStageOf(record.text) === "D4 根本原因";
			if (state.queryFilter === "pending") return !linkedLines.has(Number(record.line));
			return true;
		})
		// 关键测量值切片排在前面，让需要重点复核的记录第一屏可见。
		.sort((a, b) => {
			const keyA = /310\s*mj/i.test(String(a.text || "")) ? 1 : 0;
			const keyB = /310\s*mj/i.test(String(b.text || "")) ? 1 : 0;
			return keyB - keyA || Number(a.line) - Number(b.line);
		});
	const sourceRows = attachments
		.map((item) => {
			const active = item.id === attachment?.id;
			const parsed = item.parseStatus === "parsed";
			const unsupported = item.parseStatus === "unsupported";
			const count = Array.isArray(item.records) ? item.records.length : 0;
			return `<button type="button" class="query-v2-source ${active ? "is-selected" : ""}" data-action="select-global-source" data-id="${e(item.id)}" aria-pressed="${active}"><span class="query-v2-source-icon">${icon("file", 17)}</span><span class="query-v2-source-copy"><strong title="${e(item.name)}">${e(shortFileName(item.name, 24))}</strong><small>${e(attachmentTypeLabel(item))} · ${parsed ? `${count} 条` : unsupported ? "暂不支持解析" : "待解析"}</small></span><span class="query-v2-source-state ${parsed ? "is-parsed" : unsupported ? "is-unsupported" : "is-pending"}">${e(parsed ? "已解析" : unsupported ? "未解析" : "待解析")}</span></button>`;
		})
		.join("");
	const sliceCards = visibleRecords
		.map((record) => {
			const line = Number(record.line) || 0;
			const linked = linkedLines.has(line);
			const stage = queryStageOf(record.text);
			const text = normalizeEnergyUnits(record.text);
			const hit = queryHitLabel(text, keyword);
			// 310 mJ 是本案真实关键测量值，用细蓝框和琥珀标作为视觉重点。
			const key = /310\s*mj/i.test(text);
			const keyValue = text.match(/(\d+(?:\.\d+)?\s*(?:mJ|mj|毫焦))/);
			const hitLabel = hit || (key && keyValue ? `命中: ${normalizeEnergyUnits(keyValue[1])}` : "");
			return `<article class="query-v2-slice ${key ? "is-key" : ""} ${linked ? "is-linked" : ""}">
				<header class="query-v2-slice-head">
					<span class="query-v2-page">第 ${line || "—"} 页</span>
					${stage ? `<span class="query-v2-stage">${e(stage)}</span>` : ""}
					${hitLabel ? `<span class="query-v2-hit">${e(hitLabel)}</span>` : ""}
					${linked ? `<span class="query-v2-linked">${icon("check", 11)} 已在证据链</span>` : `<button type="button" class="query-v2-link" data-action="link-query-record" data-case-id="${e(activeCase.id)}" data-attachment-id="${e(attachment.id)}" data-line="${line}">${icon("plus", 11)} 加入证据链</button>`}
				</header>
				<p title="${e(String(record.text || ""))}">${highlightQueryText(text, keyword || (key ? "310 mJ" : ""))}</p>
			</article>`;
		})
		.join("");
	const parseLabel =
		attachment?.parseStatus === "parsed"
			? "已解析"
			: attachment?.parseStatus === "unsupported"
				? "暂不支持解析"
				: "待解析";
	const fileName = attachment ? shortFileName(attachment.name, 30) : "";
	const emptyText =
		matchKey && globalQuery.status === "running"
			? "正在查询案件记录…"
			: matchKey && globalQuery.status === "failed"
				? "查询失败，请修改关键词后重试。"
				: !attachments.length
					? "当前案件尚无载入文件"
					: !records.length
						? "当前文件尚无结构化记录"
						: keyword
							? "没有匹配关键词的记录"
							: "当前筛选下没有记录";
	return `<section class="global-workspace view-query query-v2">
		<header class="global-heading query-v2-heading"><div class="query-v2-heading-copy"><h1>数据查询</h1><p>从案件文件进入记录筛选，并将命中内容一键加入证据链。</p></div><div class="global-header-tools"><span class="global-total"><strong>${records.length}</strong> 条记录</span><label class="global-search">${icon("search", 15)}<input type="search" data-filter="query-keyword" data-scope="header" value="${e(state.queryKeyword)}" placeholder="搜索文件或记录内容"></label></div></header>
		<div class="query-v2-badges"><span class="query-v2-badge is-blue">案件文件 <b>${attachments.length}</b></span><span class="query-v2-badge is-green">可解析 <b>${parsedCount}</b></span><span class="query-v2-badge is-amber">暂不支持解析 <b>${unsupportedCount}</b></span><span class="query-v2-badge is-purple">已载入记录 <b>${recordTotal}</b></span></div>
		${renderCaseCarousel(cases, activeCase, state.queryCasePickerOpen, "query", "", "analysis-tabs")}
		<div class="query-v2-workbench">
			<aside class="query-v2-pane query-v2-sources"><header class="query-v2-pane-head"><div><span>${icon("file", 16)}</span><h2>数据源</h2><small>${activeCase ? e(caseSummary(activeCase)) : "未选择案件"}</small></div><span class="query-v2-count">${attachments.length} 个文件</span></header><div class="query-v2-pane-body"><div class="query-v2-source-list">${sourceRows || `<p class="query-v2-empty">${emptyText}</p>`}</div></div></aside>
			<section class="query-v2-pane query-v2-records"><header class="query-v2-pane-head"><div><span>${icon("activity", 16)}</span><h2>结构化记录</h2><small>${attachment ? e(fileName) : "未选择文件"}</small></div>${attachment ? `<span class="query-v2-status ${attachment.parseStatus === "parsed" ? "is-parsed" : "is-unsupported"}">${e(parseLabel)}</span>` : ""}</header><div class="query-v2-toolbar"><label class="query-v2-keyword">${icon("search", 13)}<span>筛选关键词：</span><input type="search" data-filter="query-keyword" data-scope="pane" value="${e(state.queryKeyword)}" placeholder="曝光能量"></label><div class="query-v2-pills"><button type="button" class="query-v2-pill ${state.queryFilter === "all" ? "is-active" : ""}" data-action="query-filter" data-value="all">全部 (${records.length})</button><button type="button" class="query-v2-pill ${state.queryFilter === "d4" ? "is-active" : ""}" data-action="query-filter" data-value="d4">D4 根本原因 (${d4Records.length})</button><button type="button" class="query-v2-pill ${state.queryFilter === "pending" ? "is-active" : ""}" data-action="query-filter" data-value="pending">待入链 (${pendingRecords.length})</button></div></div><div class="query-v2-pane-body query-v2-slice-list">${sliceCards || `<p class="query-v2-empty">${emptyText}</p>`}</div></section>
			<aside class="query-v2-pane query-v2-inspector"><header class="query-v2-pane-head"><div><span>${icon("shield", 16)}</span><h2>数据源状态</h2></div></header><div class="query-v2-pane-body"><dl class="query-v2-fields"><div><dt>案件</dt><dd>${activeCase ? e(caseSummary(activeCase)) : "—"}</dd></div><div><dt>文件类型</dt><dd>${attachment ? `${e(attachmentTypeLabel(attachment))} (${e(attachmentExtension(attachment))})` : "—"}</dd></div><div><dt>解析状态</dt><dd>${e(parseLabel)}</dd></div><div><dt>记录数</dt><dd>${records.length} 条（已入链 ${linkedCount} 条）</dd></div></dl>${attachment?.parseNote ? `<p class="query-v2-note">${e(attachment.parseNote)}</p>` : ""}<p class="query-v2-storage">${icon("shield", 13)} 文件仅用于本案检索，加入证据链前不会写入分析结论。</p>${activeCase ? `<a class="btn btn-primary query-v2-enter" href="/cases?view=query&amp;caseId=${encodeURIComponent(activeCase.id)}">进入案件查询 ${icon("arrow", 13)}</a>` : ""}</div></aside>
		</div>
	</section>`;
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

function renderReportsWorkbench(config, { matches }) {
	// 报告中心只读取真实案件、已保存报告与导出记录，缺失的版本保持空态。
	const allReports = state.cases.flatMap((item) => item.reports || []);
	const visibleCases = state.cases.filter((item) =>
		matches(caseSummary(item), item.number, ...(item.reports || []).map((report) => report.title)),
	);
	const activeCase = visibleCases.find((item) => item.id === state.globalReportCaseId) || visibleCases[0] || null;
	if (activeCase) state.globalReportCaseId = activeCase.id;
	const reports = activeCase
		? [...(activeCase.reports || [])].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
		: [];
	const visibleReports = activeCase
		? reports.filter((report) => matches(report.title, caseSummary(activeCase), activeCase.number))
		: [];
	const selected = visibleReports.find((report) => report.id === state.reportId) || null;
	const moment = (value) => {
		const parsed = new Date(value || "");
		return Number.isNaN(parsed.getTime())
			? "—"
			: parsed.toLocaleString("zh-CN", {
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
					hour: "2-digit",
					minute: "2-digit",
					hour12: false,
				});
	};
	const draftRow = activeCase
		? `<button type="button" class="report-version ${selected ? "" : "selected"}" data-action="select-report" data-report-id=""><span class="report-version-title"><strong title="实时草稿 · 8D 报告">实时草稿 · 8D 报告</strong><span class="report-pill report-pill-amber">未保存</span></span><span class="report-version-meta">数据更新 ${e(moment(activeCase.updatedAt))} · 基于当前案件</span></button>`
		: "";
	const versionRows = visibleReports
		.map((report) => {
			const formats = [...new Set((report.exports || []).map((file) => file.format.toUpperCase()))];
			return `<button type="button" class="report-version ${selected?.id === report.id ? "selected" : ""}" data-action="select-global-report" data-id="${e(report.id)}" data-case-id="${e(activeCase.id)}"><span class="report-version-title"><strong title="${e(report.title)}">${e(report.title)}</strong><span class="report-pill report-pill-green">已保存</span></span><span class="report-version-meta">${e(moment(report.createdAt))} · ${e(formats.join("、") || "未导出")}</span></button>`;
		})
		.join("");
	const toc = activeCase
		? reportTocItems(activeCase)
				.map(([key, code, label, tone, note]) => {
					// D4 的曝光能量缺少 mJ 闭环值，目录备注与状态点改为待核查，不升级为已确认。
					const hasExposureGap = key === "d4" && String(activeCase.stageNotes?.d4 || "").includes("曝光能量");
					const adjustedNote = hasExposureGap ? "含待核查" : note;
					const adjustedTone = hasExposureGap ? "warning" : tone;
					const current = key === "d6";
					return `<button type="button" class="report-toc-item is-${e(adjustedTone)}${current ? " is-active" : ""}" data-action="jump-report" data-section="${e(key)}"${current ? ' aria-current="step"' : ""}><span class="report-toc-dot"></span><span class="report-toc-code">${e(code)}</span><span class="report-toc-label">${e(label)}</span><span class="report-toc-note">${e(adjustedNote)}</span></button>`;
				})
				.join("")
		: "";
	const exportDisabled = !selected;
	const exportButton = (format) =>
		`<button class="btn btn-quiet" type="button" data-action="export-report" data-format="${format}" data-report-id="${e(selected?.id || "")}" data-case-id="${e(activeCase.id)}"${exportDisabled ? " disabled" : ""} title="${exportDisabled ? "先保存报告版本后可导出" : `导出当前版本 ${format.toUpperCase()}`}">${icon("download", 15)}<span>导出 ${format.toUpperCase()}</span></button>`;
	const evidenceCount = activeCase?.evidence?.length || 0;
	const focusedExports = selected?.exports?.length
		? selected.exports
		: reports.flatMap((report) => report.exports || []);
	const exportFormats = [...new Set(focusedExports.map((file) => file.format.toUpperCase()))];
	const reportPreview = reportPaper(activeCase, selected, state);
	const checks = activeCase
		? [
				activeCase.closure?.validation ? "" : "D6 效果验证持续跟进，尚未完成闭环",
				activeCase.closure?.prevention ? "" : "D7 预防再发文件未修订",
				String(activeCase.stageNotes?.d4 || "").includes("曝光能量") ? "D4 曝光能量缺 mJ 闭环值" : "",
			].filter(Boolean)
		: [];
	const workbench = activeCase
		? `<div class="report-center-workbench">
			<aside class="report-side report-center-side"><section class="report-side-card report-center-version-card"><div class="report-card-head"><h2>报告版本 <span title="${e(caseSummary(activeCase))}，${reports.length} 份">${e(activeCase.customer)} · ${e(activeCase.title)}，${reports.length} 份</span></h2></div><div class="report-version-list">${draftRow}${versionRows}</div>${reports.length ? "" : '<p class="report-center-hint">尚无已保存版本，生成新版本后会出现在这里。</p>'}</section><section class="report-side-card report-center-toc-card"><div class="report-card-head"><h2>报告目录导航 <span>D1–D8</span></h2></div><div class="report-toc">${toc}</div></section></aside>
			<section class="report-main report-center-main"><div class="report-toolbar report-center-toolbar"><div class="report-toolbar-copy"><h1>8D 质量改善报告预览</h1></div><div class="case-controls"><button class="btn btn-primary" type="button" data-action="open-global-report-form">${icon("plus", 15)}<span>生成新版本</span></button>${exportButton("pdf")}${exportButton("pptx")}</div></div><div class="report-canvas report-center-canvas" data-report-canvas>${reportPreview}</div></section>
			<aside class="report-side report-center-side"><section class="report-side-card"><div class="report-card-head"><h2>导出与来源</h2><span class="report-pill ${selected ? "report-pill-green" : "report-pill-gray"}">${selected ? "已保存" : "草稿"}</span></div><dl class="report-center-fields"><div><dt>当前案件</dt><dd>${e(caseSummary(activeCase))}</dd></div><div><dt>案件阶段</dt><dd>${e(activeCase.stage)} · ${e(stageName(activeCase.stage))}</dd></div><div><dt>证据来源</dt><dd>${evidenceCount} 项已关联</dd></div><div><dt>导出记录</dt><dd>${focusedExports.length ? `${focusedExports.length} 次${exportFormats.length ? ` (${e(exportFormats.join("、"))})` : ""}` : "0 次"}</dd></div></dl></section><section class="report-side-card report-check-card"><div class="report-card-head"><h2>${icon("alert", 14)}客户输出前检查</h2><span class="report-pill ${checks.length ? "report-pill-amber" : "report-pill-green"}">${checks.length ? `${checks.length} 项待处理` : "可输出"}</span></div>${checks.length ? `<ul class="report-check-list">${checks.map((item) => `<li>${e(item)}</li>`).join("")}</ul>` : '<p class="report-check-empty">当前没有阻塞项。</p>'}<div class="report-switch-row"><span>隐藏内部核对标签</span><button type="button" class="report-switch ${state.hideInternal ? "is-on" : ""}" role="switch" aria-checked="${state.hideInternal}" data-action="toggle-report-tags" aria-label="隐藏内部核对标签"><span></span></button></div></section><a class="btn btn-primary report-center-enter" href="/cases?view=reports&amp;caseId=${encodeURIComponent(activeCase.id)}">进入案件工作台 ${icon("arrow", 13)}</a></aside>
		</div>`
		: `<div class="report-center-empty">${icon("file", 28)}<strong>没有匹配的报告或案件</strong><span>调整搜索关键词后重试。</span></div>`;
	return `<section class="global-workspace view-reports report-center"><header class="global-heading report-center-heading"><div class="report-center-heading-copy"><h1>${config.title}</h1><p>集中管理多案件 8D 报告版本、结构化预览与客户合规导出。</p></div><div class="global-header-tools"><span class="global-total"><strong>${allReports.length}</strong> 条记录</span><label class="global-search">${icon("search", 15)}<input type="search" data-filter="workspace" value="${e(state.workspaceQuery)}" placeholder="搜索报告或案件"></label></div></header><div class="query-v2-badges report-center-badges">${renderGlobalMetrics()}</div>${visibleCases.length ? renderCaseCarousel(visibleCases, activeCase, state.reportsCasePickerOpen, "reports", "", "analysis-tabs") : '<p class="report-center-no-match">没有匹配的案件或报告</p>'}${workbench}${state.globalReportForm && activeCase ? renderCaseForm("report", activeCase) : ""}</section>`;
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
	// 报告中心使用内联数据徽标，不再堆叠大指标卡片。
	const reports = state.cases.flatMap((item) => item.reports || []);
	const exports = reports.flatMap((report) => report.exports || []);
	return [
		["已保存报告", reports.length, "is-blue"],
		["可生成案件", state.cases.length, "is-amber"],
		["PDF 导出", exports.filter((file) => file.format === "pdf").length, "is-green"],
		["PPTX 导出", exports.filter((file) => file.format === "pptx").length, "is-purple"],
	]
		.map(([label, value, tone]) => `<span class="query-v2-badge ${tone}">${label} <b>${value}</b></span>`)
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
	// 全局数据查询同样锁定一屏，三栏内部各自滚动。
	caseMain?.classList.toggle("is-query", !state.current && state.view === "query" && !state.error);
	// 报告中心同样只允许三栏内部滚动，避免整页出现纵向滚动条。
	caseMain?.classList.toggle("is-reports", !state.current && state.view === "reports" && !state.error);
	// 只有进入具体案件才显示“案件工作台”层级，全局工作区保持两级面包屑。
	const showCaseRoot = Boolean(state.current) && !state.error;
	if (breadcrumbRoot) breadcrumbRoot.hidden = !showCaseRoot;
	if (breadcrumbSep) breadcrumbSep.hidden = !showCaseRoot;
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
	breadcrumb.textContent = state.current.title || "案件详情";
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

// 生成 8D 报告版本；案件详情与全局报告中心共用同一套章节、来源与快照规则。
async function createReportFromValues(record, values) {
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
			: (record.evidence || [])
					.filter((item) => item.status !== "pending")
					.map(({ id, title, source, location }) => ({ id, title, source, location }));
	const report = {
		id: newId(),
		title: values.title,
		createdAt: new Date().toISOString(),
		status: "已保存",
		sections,
		sources,
		internalNotes: reportChecks(record),
		caseSnapshot: {
			number: record.number,
			title: record.title,
			customer: record.customer,
			part: record.part,
			customerPart: record.customerPart || "",
			batch: record.batch || "",
			quantity: record.quantity ?? null,
			quantityTotal: record.quantityTotal ?? null,
			defectRate: record.defectRate || "",
			severity: record.severity || "",
			productionDate: record.productionDate || "",
			productionDateStatus: record.productionDateStatus || "confirmed",
			stage: record.stage,
			closure: structuredClone(record.closure || {}),
		},
	};
	await api(`/api/cases/${encodeURIComponent(record.id)}`, {
		method: "PATCH",
		body: JSON.stringify({ reports: [...(record.reports || []), report] }),
	});
	return report;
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
	// 全局报告中心没有 state.current，按当前选中案件生成并停留在报告中心。
	if (form.dataset.form === "report" && !state.current) {
		const record = state.cases.find((item) => item.id === state.globalReportCaseId);
		if (!record) throw new Error("请先选择案件");
		const report = await createReportFromValues(record, values);
		state.globalReportForm = false;
		state.reportId = report.id;
		await loadCases();
		render();
		return notify("报告已保存");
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
		state.querySource = source.id;
		state.querySourceName = source.name;
		state.queryTerm = values.term || "";
		state.queryFrom = values.from || "";
		state.queryTo = values.to || "";
		state.queryExecuted = true;
		state.queryStatus = "running";
		state.queryResults = [];
		state.queryTotal = 0;
		state.queryTruncated = false;
		setBusy(true);
		render();
		try {
			const response = await api(`/api/cases/${encodeURIComponent(state.current.id)}/query`, {
				method: "POST",
				body: JSON.stringify({
					attachmentId: source.id,
					term: values.term || "",
					from: values.from ? new Date(from).toISOString() : "",
					to: values.to ? new Date(to).toISOString() : "",
					scope: "case",
					limit: 50,
				}),
			});
			state.queryStatus = String(response?.status || "no_match");
			state.queryTotal = Number(response?.total || 0);
			state.queryTruncated = Boolean(response?.truncated);
			state.queryResults = Array.isArray(response?.results)
				? response.results.map((item) => ({
						...item,
						attachmentId: item?.source?.attachmentId || source.id,
						line: item?.row ?? item?.line,
						timestamp: item?.businessTime || item?.timestamp || item?.date || "",
						sourceName: item?.source?.name || source.name,
						sourceLocation: item?.source?.location || source.location || "",
					}))
				: [];
		} catch (error) {
			state.queryStatus = "failed";
			throw error;
		} finally {
			setBusy(false);
			render();
		}
	}
	if (form.dataset.form === "report") {
		const report = await createReportFromValues(state.current, values);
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
	const sourceId = result.attachmentId || result.source?.attachmentId || state.querySource;
	const source = state.current.attachments?.find((item) => item.id === sourceId);
	if (!source) throw new Error("来源文件不存在");
	const row = Number(result.row ?? result.line) || 0;
	const businessTime = result.businessTime || result.timestamp || result.date || "";
	const evidence = {
		id: newId(),
		title: String(result.text || "").slice(0, 120),
		kind: source.kind || "文件记录",
		source: result.sourceName || result.source?.name || source.name,
		location:
			result.sourceLocation || result.source?.location || (source.location || "") + (row ? ` · 第 ${row} 行` : ""),
		date: businessTime,
		excerpt: String(result.text || ""),
		attachmentId: sourceId,
		strength: "A",
		status: "pending",
		querySnapshot: {
			sourceAttachmentId: sourceId,
			sourceName: result.sourceName || result.source?.name || source.name,
			filters: { keyword: state.queryTerm, from: state.queryFrom, to: state.queryTo },
			row: row || null,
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

async function addQueryRecordEvidence(caseId, attachmentId, line) {
	const item = state.cases.find((entry) => entry.id === caseId);
	const source = item?.attachments?.find((entry) => entry.id === attachmentId);
	const record = source?.records?.find((entry) => Number(entry.line) === Number(line));
	if (!item || !source || !record) throw new Error("记录已变化，请重新载入");
	const existing = (item.evidence || []).some((evidence) => {
		if (evidence.querySnapshot?.sourceAttachmentId === attachmentId)
			return Number(evidence.querySnapshot.row) === Number(line);
		if (evidence.attachmentId !== attachmentId) return false;
		const range = queryPageRange(evidence.location);
		return Boolean(range && line >= range[0] && line <= range[1]);
	});
	if (existing) return notify("该记录已在证据链中");
	const evidence = {
		id: newId(),
		title: String(record.text || "").slice(0, 80),
		kind: "案件文件记录",
		source: source.name,
		location: `第 ${line} 页`,
		date: record.timestamp || record.date || "",
		excerpt: String(record.text || ""),
		attachmentId: source.id,
		strength: "A",
		status: "pending",
		querySnapshot: {
			sourceAttachmentId: source.id,
			sourceName: source.name,
			filters: { keyword: state.queryKeyword, filter: state.queryFilter },
			row: line,
		},
	};
	await api(`/api/cases/${encodeURIComponent(caseId)}`, {
		method: "PATCH",
		body: JSON.stringify({ evidence: [...(item.evidence || []), evidence] }),
	});
	// 数据查询页保持原位，只刷新真实数据，让切片立即变为“已在证据链”。
	await loadCases();
	notify("已加入证据链");
	render();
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

async function downloadReport(reportId, format, caseId = state.current?.id) {
	if (!caseId) throw new Error("请先选择案件");
	const internalOption = format === "pdf" ? `&hideInternal=${state.hideInternal}` : "";
	const response = await fetch(
		`/api/cases/${encodeURIComponent(caseId)}/reports/${encodeURIComponent(reportId)}/export?format=${encodeURIComponent(format)}${internalOption}`,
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
	const record = state.current?.id === caseId ? state.current : state.cases.find((item) => item.id === caseId);
	const report = (record?.reports || []).find((item) => item.id === reportId);
	link.download = `${String(report?.title || "客诉报告")
		.replace(/[<>:"/\\|?*\r\n]/g, "_")
		.slice(0, 100)}.${format}`;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	// 全局报告中心导出后刷新列表，让导出次数与格式立即反映真实记录。
	if (state.current?.id === caseId) await refresh(caseId);
	else {
		await loadCases();
		render();
	}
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
	if (event.target.dataset.filter === "query-keyword") {
		const start = event.target.selectionStart;
		const scope = event.target.dataset.scope || "header";
		state.queryKeyword = event.target.value;
		renderGlobalWorkspace();
		const next =
			root.querySelector(`[data-filter="query-keyword"][data-scope="${scope}"]`) ||
			root.querySelector('[data-filter="query-keyword"]');
		if (next) {
			next.focus();
			next.setSelectionRange(start, start);
		}
		return;
	}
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
	if (event.target.dataset.filter !== "query" || event.isComposing) return;
	const start = event.target.selectionStart;
	state.query = event.target.value;
	state.page = 1;
	renderDashboard();
	const next = root.querySelector('[data-filter="query"]');
	next.focus();
	next.setSelectionRange(start, start);
});
root.addEventListener("compositionend", (event) => {
	if (event.target.dataset.filter === "query" && event.target.value !== state.query) {
		event.target.dispatchEvent(new Event("input", { bubbles: true }));
	}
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
		// 链接支持浏览器原生导航，点击案件行其余区域仍沿用站内打开逻辑。
		if (event.target.closest(".queue-case-link, .queue-task-link")) return;
		if (action === "queue-filter") {
			state.dashboardQueueFilter = actionNode.dataset.filter || "";
			state.page = 1;
			renderDashboard();
			root.querySelector('[data-action="queue-filter"][aria-pressed="true"]')?.focus();
			return;
		}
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
		if (action === "select-global-case-query") {
			const target = state.cases.find((item) => item.id === id);
			state.queryCaseId = id;
			// 切换案件后只保留该案件自己的文件，避免跨项目来源混排。
			state.queryAttachmentId = target?.attachments?.[0]?.id || "";
			state.queryCasePickerOpen = false;
			return renderGlobalWorkspace();
		}
		if (action === "query-filter") {
			state.queryFilter = actionNode.dataset.value || "all";
			return renderGlobalWorkspace();
		}
		if (action === "link-query-record") {
			return addQueryRecordEvidence(
				actionNode.dataset.caseId,
				actionNode.dataset.attachmentId,
				Number(actionNode.dataset.line),
			);
		}
		if (action === "open-query-case-picker") {
			state.queryCasePickerOpen = true;
			return renderGlobalWorkspace();
		}
		if (action === "close-query-case-picker") {
			state.queryCasePickerOpen = false;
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
			action === "open-evidence-case-picker" ||
			action === "open-reports-case-picker"
		) {
			if (action.includes("analysis")) state.analysisCasePickerOpen = true;
			else if (action.includes("actions")) state.actionsCasePickerOpen = true;
			else if (action.includes("reports")) state.reportsCasePickerOpen = true;
			else state.evidenceCasePickerOpen = true;
			return renderGlobalWorkspace();
		}
		if (
			action === "close-analysis-case-picker" ||
			action === "close-actions-case-picker" ||
			action === "close-evidence-case-picker" ||
			action === "close-reports-case-picker"
		) {
			if (action.includes("analysis")) state.analysisCasePickerOpen = false;
			else if (action.includes("actions")) state.actionsCasePickerOpen = false;
			else if (action.includes("reports")) state.reportsCasePickerOpen = false;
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
			// 查询页只更新自己的文件选择，避免与证据工作区的选中项互相覆盖。
			if (state.view === "query") state.queryAttachmentId = id;
			else state.globalAttachmentId = id;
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
		if (action === "select-global-case-reports") {
			// 切换案件时清空版本选中，回到该案件的实时草稿预览。
			state.globalReportCaseId = id;
			state.reportId = null;
			state.reportsCasePickerOpen = false;
			return renderGlobalWorkspace();
		}
		if (action === "open-global-report-form") {
			if (!state.globalReportCaseId) return notify("请先选择案件", true);
			state.globalReportForm = true;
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
			state.queryStatus = "";
			state.queryTotal = 0;
			state.queryTruncated = false;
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
		if (action === "retry") return bootstrap();
		if (action === "refresh") return refresh(state.current?.id);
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
			if (new URLSearchParams(location.search).has("evidenceId")) setRoute("evidence");
			return render();
		}
		if (action === "show-attachment-evidence") {
			const attachmentId = actionNode.dataset.attachmentId;
			const item = (state.current.evidence || []).find((evidence) => evidence.attachmentId === attachmentId);
			if (!item) return notify("该资料还没有关联证据", true);
			state.selectedEvidence = item.id;
			state.evidenceMode = "detail";
			setRoute("evidence", state.current.id, item.id);
			return render();
		}
		if (action === "ingest-attachment") return ingestAttachment(actionNode.dataset.attachmentId);
		if (action === "close-form") {
			state.form = "";
			state.formHtml = "";
			// 报告中心的全局生成表单与案件详情共用关闭动作，需要一并复位。
			state.globalReportForm = false;
			return render();
		}
		if (action === "close-query-form") {
			setRoute("evidence", state.current.id);
			return render();
		}
		if (action === "select-evidence") {
			state.selectedEvidence = actionNode.dataset.evidenceId;
			state.evidenceMode = "detail";
			setRoute("evidence", state.current.id, state.selectedEvidence);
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
			return downloadReport(
				actionNode.dataset.reportId,
				actionNode.dataset.format,
				actionNode.dataset.caseId || state.current?.id,
			);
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
			state.evidenceMode = "detail";
			setRoute("evidence", state.current.id, state.selectedEvidence);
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
			setRoute("dashboard", null);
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
	clearTimeout(globalQuery?.timer);
	globalQuery = undefined;
	const params = new URLSearchParams(window.location.search);
	const requestedView = params.get("view") || "dashboard";
	state.view = requestedView in viewTabs || requestedView === "knowledge" ? requestedView : "dashboard";
	state.tab = viewTabs[state.view] || "overview";
	state.queryOpen = state.view === "query";
	const evidenceId = state.view === "evidence" && params.get("evidenceId");
	state.selectedEvidence = evidenceId || null;
	state.evidenceMode = evidenceId ? "detail" : "intake";
	state.current = null;
	await refresh(params.get("caseId") || undefined);
}

window.addEventListener("popstate", () => void bootstrap());
window.addEventListener("pageshow", (event) => {
	if (event.persisted) void bootstrap();
});
void bootstrap();
