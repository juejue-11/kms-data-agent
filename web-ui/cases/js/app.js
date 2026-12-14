import { graphCases } from "./graph-data.js";
import { attachmentKind, e, icon, renderCaseForm, renderPanel, reportChecks } from "./panels.js";
import { isClosed, needsVerification, phaseIndex, phases, stageName } from "./workflow.js";

// 页面状态只缓存当前视图，案件本身始终从同一个所有者隔离的服务端接口读取。
const root = document.getElementById("case-app");
const breadcrumb = document.getElementById("case-breadcrumb-current");
const breadcrumbRoot = document.getElementById("case-breadcrumb-root");
const breadcrumbSep = document.getElementById("case-breadcrumb-sep");
const toastNode = document.getElementById("case-toast");
let unmountGraph;
let graphVersion = 0;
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
	phase: "",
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
	knowledgeEdit: null,
	form: "",
	error: "",
};
let toastTimer;

// 旧的案件详情链接仍默认进入概览。
function routeView(params) {
	const view = params.get("view") || (params.has("graphId") ? "graph" : "dashboard");
	return Object.hasOwn(viewTabs, view) || view === "knowledge" || view === "graph" ? view : "dashboard";
}

document.getElementById("sidebar-new-case").addEventListener("click", openNewCase);

function setRoute(view, caseId = state.current?.id, evidenceId) {
	state.view = view;
	state.tab = viewTabs[view] || "overview";

	const params = new URLSearchParams();
	if (view !== "dashboard" || !caseId) params.set("view", view);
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
	if (isClosed(item)) return [];
	const tasks = [];
	for (const evidence of item.evidence || []) {
		if (evidence.status !== "pending") continue;
		tasks.push({
			kind: "evidence",
			evidenceId: evidence.id,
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
			actionId: action.id,
			title: action.title,
			owner: action.owner || "",
			due: action.due || "",
			status: action.status,
			view: "actions",
		});
	}
	// 改善与验证没有单独措施时，仍以案件真实阶段提示效果验证，期限保持为空。
	if (needsVerification(item) && !tasks.some((task) => task.kind === "action" && task.status === "verify")) {
		tasks.push({
			kind: "verification",
			title: "完成效果验证",
			owner: "",
			due: "",
			status: "verify",
			view: "actions",
		});
	}
	// 效果已验证后仍要跟进预防措施和签发，不能把案件从待办中漏掉。
	if (
		phaseIndex(item.stage) === phaseIndex("D7") ||
		(phaseIndex(item.stage) === phaseIndex("D5") && item.closure?.validation)
	) {
		tasks.push({
			kind: "closure",
			title: !item.closure?.validation
				? "确认改善效果"
				: !item.closure?.prevention
					? "确认预防再发措施"
					: !item.closure?.reportIssued
						? "确认报告签发"
						: "完成结案检查",
			owner: item.owner,
			due: "",
			status: "todo",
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
	const quantity = item.quantityTotal ? `${item.quantity}/${item.quantityTotal}` : item.quantity;
	const defectDetails = [
		item.customer,
		item.measured && `实测 ${item.measured}`,
		quantity != null && `不良 ${quantity} 件`,
	]
		.filter(Boolean)
		.join(" · ");
	// 历史工作区链接先选案件，点选后直接进入对应操作。
	const destination = state.view === "dashboard" ? "" : `&view=${state.view}`;
	const baseUrl = `/cases?caseId=${encodeURIComponent(item.id)}`;
	const caseUrl = baseUrl + destination;
	const taskUrl =
		task &&
		`${baseUrl}&view=${encodeURIComponent(task.view)}${task.evidenceId ? `&evidenceId=${encodeURIComponent(task.evidenceId)}` : ""}${task.actionId ? `&actionId=${encodeURIComponent(task.actionId)}` : ""}`;
	const dueDate = task?.dueTime == null ? "" : new Date(task.dueTime).toLocaleDateString("sv-SE");
	const updated = new Date(item.updatedAt);
	const updatedLabel = Number.isFinite(updated.getTime())
		? updated.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
		: "";
	let taskStatus = "待开始";
	if (task?.kind === "evidence") taskStatus = "待补证据";
	else if (task && taskMatches(task, "verification")) taskStatus = "待验证";
	else if (task?.status === "doing") taskStatus = "进行中";
	return `<tr role="row" data-view="${e(state.view)}" data-action="open-case" data-id="${e(item.id)}">
		<td role="cell" class="queue-defect">
			<a href="${e(caseUrl)}" class="queue-case-link">${e(item.title || "未命名案件")}</a>
			${defectDetails ? `<small>${e(defectDetails)}</small>` : ""}
		</td>
		<td role="cell" class="queue-stage">${e(stageName(stage))}
			${severity ? `<small class="${item.severity === "critical" ? "queue-critical" : ""}">${severity}</small>` : ""}
		</td>
		<td role="cell" class="queue-case-owner">
			<span class="queue-mobile-label">案件负责人 </span>${e(item.owner || "未分配")}
			${updatedLabel ? `<small class="queue-updated">更新 ${e(updatedLabel)}</small>` : ""}
		</td>
		<td role="cell" class="queue-next-task">
			${task ? `<a href="${e(taskUrl)}" class="queue-task-link">${e(task.title)}</a><small>${taskStatus}</small>` : isClosed(item) ? "已结案" : "暂无待办"}
		</td>
		<td role="cell" class="queue-task-owner"><span class="queue-mobile-label">待办责任人 </span>${e(task ? task.owner || "未分配" : "—")}</td>
		<td role="cell" class="queue-task-due${task?.overdue ? " is-overdue" : ""}">
			<span class="queue-mobile-label">待办期限 </span>${dueDate ? `<time datetime="${e(dueDate)}">${e(dueDate)}</time>` : task ? "未设期限" : "—"}
			${task?.overdue ? '<small class="queue-overdue">已逾期</small>' : ""}
		</td>
	</tr>`;
}

function renderDashboard() {
	const destination = {
		evidence: "查看资料",
		query: "查找记录",
		analysis: "调查分析",
		actions: "跟进措施",
		reports: "查看报告",
	}[state.view];
	breadcrumb.textContent = "全部案件";
	const needle = state.query.trim().toLocaleLowerCase();
	const cases = state.cases.filter(
		(item) =>
			(!state.phase ||
				(state.phase === "closed"
					? isClosed(item)
					: !isClosed(item) && String(phaseIndex(item.stage)) === state.phase)) &&
			(!state.severity || item.severity === state.severity) &&
			(!needle ||
				[item.number, item.title, item.customer, item.part, item.customerPart, item.batch, item.owner].some(
					(value) =>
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
			<h1 class="pcb-page-title">${destination ? `选择案件 · ${destination}` : "全部案件"}</h1>
			<div class="dashboard-actions"><a class="desk-tool" href="/cases?view=knowledge">知识审核</a>
				<label class="dashboard-search">${icon("search", 16)}<input name="query" type="text" inputmode="search" aria-label="搜索案件" placeholder="搜索案件、客户、料号或批次" value="${e(state.query)}" data-filter="query"></label>
			</div>
		</header>
		<div class="dashboard-columns">
			<section class="dashboard-section case-table-section" aria-label="案件队列">
				<div class="case-list-head">
					<div class="dashboard-queue-filters" role="group" aria-label="案件筛选">${queueFilters.map(renderFilter).join("")}</div>
					${toolMenu(
						"queue-due",
						taskMode ? priorityFilters.find((entry) => entry.value === filter).label : "待办",
						`<aside class="dashboard-rail">
				<section class="dashboard-section rail-panel priority-panel">
					<div class="rail-heading"><h2>按期限筛选</h2><button type="button" class="rail-refresh" data-action="refresh">刷新</button></div>
					<div class="priority-filters" role="group" aria-label="按待办期限筛选">${priorityFilters.map(renderFilter).join("")}</div>
				</section>
				${agentActions.length ? `<section class="dashboard-section rail-panel agent-panel"><div class="rail-heading"><h2>Agent 动态<span class="rail-count">${agentActions.length}</span></h2><details class="rail-more"><summary aria-label="Agent 动态更多操作">${icon("more", 16)}</summary><div class="rail-more-menu"><button type="button" data-action="refresh">刷新数据</button></div></details></div><ul class="agent-list">${agentActions.map(({ item, activity }) => `<li><button type="button" class="agent-item" data-action="open-case" data-id="${e(item.id)}"><span class="agent-file" aria-hidden="true">${icon("file", 16)}</span><span class="agent-copy"><strong>${e(activity.text)}</strong><small>${e(item.number)} · ${e(formatDate(activity.at, { month: "2-digit", day: "2-digit" }))}</small></span></button></li>`).join("")}</ul><button type="button" class="rail-link" data-action="open-case" data-id="${e(agentActions[0].item.id)}" data-view="dashboard">查看案件动态 ${icon("arrow", 13)}</button></section>` : ""}
			</aside>`,
					)}
					<label class="dashboard-filter"><span class="visually-hidden">按办理阶段筛选</span><select data-filter="phase"><option value="">全部阶段</option>${[...phases.map(({ label }, i) => [String(i), label]), ["closed", "已结案"]].map(([key, label]) => `<option value="${key}"${state.phase === key ? " selected" : ""}>${label}</option>`).join("")}</select></label>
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
					rows.length > 10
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

		</div>
	</section>`;
}

// 辅助面板复用原生弹层，键盘和触屏都能直接操作。
function toolMenu(id, label, body, tone = "") {
	return `<button type="button" class="desk-tool ${tone}" style="anchor-name:--${id}" popovertarget="${id}">${label}<span aria-hidden="true">⌄</span></button><div id="${id}" class="desk-menu" style="position-anchor:--${id}" popover>${body}</div>`;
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
	root.innerHTML = `<section class="case-dashboard knowledge-workspace"><header class="dashboard-heading"><div><h1>知识审核</h1></div><label class="dashboard-search">${icon("search", 16)}<input type="search" data-filter="knowledge" value="${e(state.knowledgeQuery)}" placeholder="搜索知识或案件"></label></header><section class="dashboard-section knowledge-section"><div class="case-list-head"><label class="dashboard-filter"><span class="visually-hidden">筛选审核状态</span><select data-filter="knowledge-status"><option value=""${state.knowledgeStatus === "" ? " selected" : ""}>全部状态</option><option value="pending"${state.knowledgeStatus === "pending" ? " selected" : ""}>待审核</option><option value="published"${state.knowledgeStatus === "published" ? " selected" : ""}>已发布</option><option value="returned"${state.knowledgeStatus === "returned" ? " selected" : ""}>已退回</option></select></label></div><div class="knowledge-list">${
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

// 选案和历史回退可能交错，旧请求不能覆盖当前关系图。
async function renderGraph(version) {
	const selectedId = new URLSearchParams(location.search).get("graphId");
	try {
		const [{ mountGraph }, cases] = await Promise.all([
			import("/cases/graph.js"),
			graphCases(state.cases, selectedId, api),
		]);
		if (version !== graphVersion) return;
		unmountGraph = mountGraph(root, {
			cases,
			selectedId,
			onSelect(id) {
				if (id === (selectedId || cases[0]?.id)) return;
				history.pushState({}, "", `/cases?${new URLSearchParams({ graphId: id })}`);
				window.PcbModuleNavigation.syncLocation();
				render();
			},
			onOpen(caseId, evidenceId) {
				setRoute("evidence", caseId, evidenceId);
				void bootstrap();
			},
		});
	} catch {
		if (version === graphVersion)
			root.innerHTML =
				'<div class="case-error">关系图加载失败 <button class="btn" data-action="retry">重新载入</button></div>';
	}
}

function render() {
	graphVersion++;
	unmountGraph?.();
	unmountGraph = undefined;
	const back = document.getElementById("case-return");
	back.hidden = Boolean(state.current) || state.view === "dashboard";
	const graphId = new URLSearchParams(location.search).get("graphId");
	back.href =
		state.view === "graph" && graphId ? `/cases?view=analysis&caseId=${encodeURIComponent(graphId)}` : "/cases";
	back.textContent = state.view === "graph" && graphId ? "返回调查分析" : "返回全部案件";
	// 工作台隐藏顶栏，详情页改用一屏双栏壳。
	const caseMain = document.querySelector(".case-main");
	caseMain?.classList.toggle("is-graph", state.view === "graph" && !state.error);
	caseMain?.classList.toggle("is-dashboard", !state.error && !state.current && Object.hasOwn(viewTabs, state.view));
	// 详情页需要锁定视口高度，工作台则保持自然滚动。
	caseMain?.classList.toggle("is-case-detail", Boolean(state.current) && !state.error);
	// 只有进入具体案件才显示“案件工作台”层级，全局工作区保持两级面包屑。
	const showCaseRoot = Boolean(state.current) && !state.error;
	if (breadcrumbRoot) breadcrumbRoot.hidden = !showCaseRoot;
	if (breadcrumbSep) breadcrumbSep.hidden = !showCaseRoot;
	if (state.error) {
		breadcrumb.textContent = "全部案件";
		root.innerHTML = `<div class="case-error"><h1>案件数据无法载入</h1><p>${e(state.error)}</p><button class="btn" data-action="retry">重新载入</button></div>`;
		return;
	}
	if (state.view === "graph") {
		void renderGraph(graphVersion);
		return;
	}
	if (state.view === "knowledge") {
		renderKnowledge();
		return;
	}
	if (!state.current) {
		renderDashboard();
		return;
	}
	breadcrumb.textContent = state.current.title || "案件详情";
	root.innerHTML =
		renderPanel(state.current, state.tab, state) +
		(state.formHtml || (state.form ? renderCaseForm(state.form, state.current, state.formPayload) : ""));
	const media = root.querySelector("[data-source-images]");
	if (media) void loadSourceImages(media, state.current);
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
		if (!selected && attachments.length === 1) sourceSelect.value = attachments[0].id;
		const queryTitle = root.querySelector(".query-panel h2");
		if (queryTitle) queryTitle.textContent = "筛选案件资料";
	}
}

// 图片仅从当前案件的附件读取。切换证据后不向新面板写入旧响应。
async function loadSourceImages(container, record) {
	const item = record.evidence.find((entry) => entry.id === container.dataset.sourceImages);
	const page = Number(item?.location?.match(/第\s*(\d+)/)?.[1]);
	if (!item?.attachmentId || !page) return;
	const url = `/api/cases/${encodeURIComponent(record.id)}/attachments/${encodeURIComponent(item.attachmentId)}/page-media`;
	try {
		const { images } = await api(`${url}?page=${page}`);
		if (!container.isConnected || !images?.length) return;
		container.innerHTML = `<details><summary>原报告第 ${page} 页图片</summary>${images.map((name) => `<img loading="lazy" alt="${e(item.title)}" src="${url}/${encodeURIComponent(name)}?page=${page}">`).join("")}</details>`;
	} catch {
		container.textContent = "图片加载失败，请打开原件查看。";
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
		// 新案没有效果验证记录，最后一步从结案检查进入。
		phases
			.filter(({ stages }) => !stages.includes("D7"))
			.map(({ stages, label }) => `<option value="${stages[0]}">${label}</option>`)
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

// 从当前案件生成 8D 报告版本，保存章节、来源与快照。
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
					.filter((item) => item.status === "confirmed")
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
		const wasClosed = isClosed(state.current);
		const closed =
			form.elements.validation.checked && form.elements.prevention.checked && form.elements.reportIssued.checked;
		const closure = {
			...state.current.closure,
			status: closed ? "closed" : "open",
			validation: form.elements.validation.checked,
			prevention: form.elements.prevention.checked,
			reportIssued: form.elements.reportIssued.checked,
			note: values.note || "",
			closedAt: closed ? state.current.closure?.closedAt || new Date().toISOString() : null,
		};
		// 验证通过后进入预防阶段，撤回验证则退回改善阶段。
		const stage = closed
			? "D8"
			: closure.validation
				? "D7"
				: phaseIndex(state.current.stage) === phaseIndex("D7")
					? "D6"
					: state.current.stage;
		await api(endpoint, {
			method: "PATCH",
			body: JSON.stringify({ closure, stage, updatedAt: state.current.updatedAt }),
		});
		state.form = "";
		await refresh(state.current.id);
		return notify(closed ? "案件已结案" : wasClosed ? "案件已重开" : "结案检查已保存");
	}
	if (form.dataset.form === "query") {
		const source = state.current.attachments?.find((item) => item.id === values.source);
		if (!source) throw new Error("请选择案件内的文件");
		const from = values.from ? Date.parse(values.from) : -Infinity;
		const to = values.to ? Date.parse(values.to) : Infinity;
		if (from > to) throw new Error("开始时间不能晚于结束时间");
		const queryCaseId = state.current.id;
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
			if (state.current?.id !== queryCaseId) return;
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
	state.evidenceMode = "detail";
	setRoute("evidence", state.current.id, evidence.id);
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
	if (["phase", "severity"].includes(event.target.dataset.filter)) {
		state[event.target.dataset.filter] = event.target.value;
		if (state.phase === "closed") state.dashboardQueueFilter = "";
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
		if (action === "open-case") {
			state.current = await api(
				`/api/cases/${encodeURIComponent(id || actionNode.closest("[data-id]")?.dataset.id)}`,
			);
			clearCaseSelection();
			const view = actionNode.dataset.view || "dashboard";
			if (view === "query" && actionNode.dataset.sourceId) state.querySource = actionNode.dataset.sourceId;
			if (view === "reports" && actionNode.dataset.reportId) state.reportId = actionNode.dataset.reportId;
			setRoute(view, state.current.id);
			state.form = "";
			state.formHtml = "";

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
				body: JSON.stringify({ stage: actionNode.dataset.stage, updatedAt: state.current.updatedAt }),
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
			if (state.view === "query" || new URLSearchParams(location.search).has("evidenceId")) setRoute("evidence");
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
			actionNode.closest("[popover]")?.hidePopover();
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

// 切换案件时清除上一案的检索条件、结果与报告选择。
function clearCaseSelection() {
	Object.assign(state, {
		querySource: "",
		querySourceName: "",
		queryTerm: "",
		queryFrom: "",
		queryTo: "",
		queryResults: null,
		queryExecuted: false,
		queryStatus: "",
		queryTotal: 0,
		queryTruncated: false,
		actionId: null,
		reportId: null,
	});
}

async function bootstrap() {
	const params = new URLSearchParams(window.location.search);
	if (params.get("caseId") !== state.current?.id) clearCaseSelection();
	state.view = routeView(params);
	state.tab = viewTabs[state.view] || "overview";
	state.actionId = params.get("actionId");
	const evidenceId = state.view === "evidence" && params.get("evidenceId");
	state.selectedEvidence = evidenceId || null;
	state.evidenceMode = evidenceId ? "detail" : "intake";
	state.current = null;
	await refresh(state.view === "graph" ? null : params.get("caseId"));
}

window.addEventListener("popstate", () => void bootstrap());
window.addEventListener("pageshow", (event) => {
	if (event.persisted) void bootstrap();
});
void bootstrap();
