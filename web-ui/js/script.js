// PCB 会话页面控制器：维护会话列表与消息 DOM。
// 进行中的请求记录在页面级 runs 表中，切换会话只解绑渲染，不中断后台生成。
const api = new window.PcbApi();
const sendBtn = document.getElementById("send-btn");
const stopBtn = document.getElementById("stop-btn");
const userInput = document.getElementById("user-input");
const chatBox = document.getElementById("chat-box");
const newSessionBtn = document.getElementById("new-session-btn");
const refreshSessionsBtn = document.getElementById("refresh-sessions-btn");
const sessionTitle = document.getElementById("session-title");
const runStatus = document.getElementById("run-status");
const usageStatus = document.getElementById("usage-status");
const usageDetails = document.getElementById("usage-details");
const usageSummary = document.getElementById("usage-summary");
const usageFields = {
	input: document.getElementById("usage-input"),
	output: document.getElementById("usage-output"),
	cacheRead: document.getElementById("usage-cache-read"),
	cacheWrite: document.getElementById("usage-cache-write"),
	cacheRate: document.getElementById("usage-cache-rate"),
	total: document.getElementById("usage-total"),
	cost: document.getElementById("usage-cost"),
	elapsed: document.getElementById("usage-elapsed"),
	model: document.getElementById("usage-model"),
};
const USD_TO_CNY_REFERENCE_RATE = 7.2;
const connectionDot = document.getElementById("connection-dot");
const connectionTitle = document.getElementById("connection-title");
const connectionDesc = document.getElementById("connection-desc");
const composerRegion = document.getElementById("composer-region");
let usagePointerInside = false;
const deleteDialog = document.getElementById("session-delete-dialog");
const deleteDialogMessage = document.getElementById("session-delete-message");
const deleteCancelBtn = document.getElementById("session-delete-cancel");
const deleteConfirmBtn = document.getElementById("session-delete-confirm");
const renameDialog = document.getElementById("session-rename-dialog");
const renameForm = document.getElementById("session-rename-form");
const renameInput = document.getElementById("session-rename-input");
const renameError = document.getElementById("session-rename-error");
const renameCancelBtn = document.getElementById("session-rename-cancel");
const renameSaveBtn = document.getElementById("session-rename-save");
const evidenceDialog = document.getElementById("evidence-dialog");
const evidencePreviewKind = document.getElementById("evidence-preview-kind");
const evidencePreviewTitle = document.getElementById("evidence-preview-title");
const evidencePreviewLocation = document.getElementById("evidence-preview-location");
const evidencePreviewText = document.getElementById("evidence-preview-text");
const evidencePreviewError = document.getElementById("evidence-preview-error");
const evidencePreviewLink = document.getElementById("evidence-preview-link");
const evidencePreviewClose = document.getElementById("evidence-preview-close");

const SELECTED_SESSION_KEY = "pcb.selectedSessionId";
const NEW_SESSION_TITLE = "新会话";
const MAX_SESSION_TITLE_LENGTH = 100;

const state = {
	sessionId: null,
	sessions: [],
	viewGeneration: 0,
	// runs 以 sessionId 为键保存本页面所有进行中的请求，activeRequest 只是其中绑定到当前视图的那个。
	runs: new Map(),
	activeRequest: null,
	loadingSession: false,
	creatingSession: false,
	deletingSessionId: null,
	renamingSessionId: null,
	pendingRenameSessionId: null,
	pendingDeleteSessionId: null,
	sessionListGeneration: 0,
	sessionListVersion: 0,
	isFollowing: true,
};

const DEFAULT_LINE_HEIGHT_PX = 20;
const FOLLOW_THRESHOLD_LINES = 1;
const JUMP_THRESHOLD_LINES = 3;
const MIN_INPUT_HEIGHT_PX = 28;
const MAX_INPUT_HEIGHT_PX = 160;
const jumpToLatestButton = document.getElementById("jump-to-latest");
let evidencePreviewGeneration = 0;

const RECONCILE_DELAY_MS = 1500;

const workspace = new window.PcbWorkspace({
	onSelect: (sessionId) => void selectSession(sessionId),
	onRename: requestRenameSession,
	onDelete: requestDeleteSession,
	sessionTitle: sessionDisplayTitle,
	onExample: (question) => {
		// 示例与普通输入共用同一发送路径；繁忙时保留用户草稿。
		if (state.activeRequest || state.loadingSession || state.creatingSession || state.deletingSessionId) return;
		userInput.value = question;
		void sendMessage();
	},
});

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asObject(value) {
	return isRecord(value) ? value : {};
}

function safeStorageGet(key) {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function safeStorageSet(key, value) {
	try {
		window.localStorage.setItem(key, value);
	} catch {
		// 隐私浏览可能禁用本地存储；服务端会话仍是最终状态来源。
	}
}

function safeStorageRemove(key) {
	try {
		window.localStorage.removeItem(key);
	} catch {
		// 隐私浏览可能禁用本地存储；清除失败不会影响当前页面状态。
	}
}

function normalizeSessionTitle(value) {
	return String(value ?? "").trim();
}

function sessionDisplayTitle(session) {
	const title = normalizeSessionTitle(session?.title);
	return title || NEW_SESSION_TITLE;
}

function makeRequestId() {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
	const bytes = new Uint8Array(16);
	if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
	else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0"));
	return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

function setConnection(connected, description = "") {
	connectionDot.dataset.state = connected ? "connected" : "offline";
	connectionTitle.textContent = connected ? "服务已连接" : "服务不可达";
	connectionDesc.textContent = description || (connected ? "会话数据已同步" : "请确认后端已启动");
}

function setRunStatus(text = "", isError = false) {
	runStatus.textContent = text;
	runStatus.classList.toggle("error", isError);
}

function setSending(sending) {
	sendBtn.disabled = sending;
	userInput.disabled = sending;
	stopBtn.hidden = !sending;
	stopBtn.disabled = Boolean(state.activeRequest?.cancelling);
	sendBtn.dataset.sending = String(sending);
	sendBtn.setAttribute("aria-label", sending ? "正在生成回答" : "发送消息");
	chatBox.setAttribute("aria-busy", String(sending));
}

function currentRequest(request) {
	// 后台请求仍然存活，因此这里不再校验视图代次；DOM 更新由 isVisibleRequest 单独把关。
	return state.runs.get(request.sessionId) === request;
}

function isVisibleRequest(request) {
	// 同一时刻只有一个会话的 DOM 可见；其余会话的请求继续累积文本，切回时再补渲染。
	return state.activeRequest === request && request.sessionId === state.sessionId;
}

function clearChat() {
	chatBox.replaceChildren();
}

function lineHeightPx() {
	const value = Number.parseFloat(window.getComputedStyle?.(chatBox)?.lineHeight || "");
	return Number.isFinite(value) && value > 0 ? value : DEFAULT_LINE_HEIGHT_PX;
}

function distanceFromBottom() {
	return Math.max(0, chatBox.scrollHeight - chatBox.clientHeight - chatBox.scrollTop);
}

function updateJumpToLatestButton() {
	const distance = distanceFromBottom();
	if (jumpToLatestButton)
		jumpToLatestButton.hidden = state.isFollowing || distance <= lineHeightPx() * JUMP_THRESHOLD_LINES;
}

function updateFollowState() {
	state.isFollowing = distanceFromBottom() <= lineHeightPx() * FOLLOW_THRESHOLD_LINES;
	updateJumpToLatestButton();
}

function scrollToLatest({ restoreFollow = false } = {}) {
	if (restoreFollow) state.isFollowing = true;
	if (!state.isFollowing) {
		updateJumpToLatestButton();
		return;
	}
	chatBox.scrollTo({ top: chatBox.scrollHeight, behavior: "auto" });
	updateFollowState();
}

function releaseFollowOnUserInput() {
	state.isFollowing = false;
	updateJumpToLatestButton();
}

function resizeUserInput() {
	userInput.style.height = "auto";
	const nextHeight = Math.max(MIN_INPUT_HEIGHT_PX, Math.min(userInput.scrollHeight, MAX_INPUT_HEIGHT_PX));
	userInput.style.height = `${nextHeight}px`;
	userInput.style.overflowY = userInput.scrollHeight > MAX_INPUT_HEIGHT_PX ? "auto" : "hidden";
	updateChatBottomPadding();
}

function updateChatBottomPadding() {
	if (!composerRegion) return;
	const reservedHeight = Math.ceil(composerRegion.offsetHeight) + 12;
	chatBox.style.paddingBottom = `${reservedHeight}px`;
	if (state.isFollowing) scrollToLatest();
}

function addWelcome() {
	workspace.showWelcome();
}

function messageContent(message) {
	if (typeof message === "string") return message;
	if (!isRecord(message)) return "";
	if (typeof message.content === "string") return message.content;
	if (Array.isArray(message.content)) {
		return message.content
			.filter((part) => isRecord(part) && typeof part.text === "string")
			.map((part) => part.text)
			.join("");
	}
	return "";
}

function sourceKind(source) {
	const sourceType = String(source?.sourceType || source?.type || "").toLowerCase();
	if (sourceType.includes("knowledge") || sourceType === "kb" || sourceType === "知识库") return "kb";
	if (sourceType.includes("local") || sourceType === "本地") return "local";
	if (sourceType.includes("web") || sourceType === "网络") return "web";
	return "unknown";
}

function sourceKindLabel(source) {
	const labels = { kb: "知识库", local: "本地降级", web: "网络", unknown: "来源" };
	return labels[sourceKind(source)];
}

function sourceTitle(source) {
	return source?.title || source?.source || source?.url || "未命名来源";
}

function closeEvidencePreview() {
	evidencePreviewGeneration += 1;
	if (evidenceDialog.open) evidenceDialog.close();
}

async function openEvidencePreview(evidenceId) {
	const sessionId = state.sessionId;
	if (!sessionId || !evidenceId) return;
	const generation = ++evidencePreviewGeneration;
	evidencePreviewKind.className = "badge kb";
	evidencePreviewKind.textContent = "引用材料";
	evidencePreviewTitle.textContent = "正在加载…";
	evidencePreviewLocation.textContent = "";
	evidencePreviewText.textContent = "正在读取引用材料…";
	evidencePreviewError.textContent = "";
	evidencePreviewLink.hidden = true;
	if (!evidenceDialog.open) evidenceDialog.showModal();
	try {
		const source = await api.getEvidence(sessionId, evidenceId);
		if (generation !== evidencePreviewGeneration || sessionId !== state.sessionId || !evidenceDialog.open) return;
		const kind = sourceKind(source);
		evidencePreviewKind.className = `badge ${kind}`;
		evidencePreviewKind.textContent = sourceKindLabel(source);
		evidencePreviewTitle.textContent = sourceTitle(source);
		evidencePreviewLocation.textContent = [
			source.documentId ? `文档 ${source.documentId}` : "",
			source.chunkId ? `片段 ${source.chunkId}` : "",
			source.page === undefined || source.page === null ? "" : `第 ${source.page} 页`,
		]
			.filter(Boolean)
			.join(" · ");
		evidencePreviewText.replaceChildren(
			window.renderEvidenceMarkdown(
				typeof source.text === "string" ? source.text : "没有可展示的证据片段。",
				sourceTitle(source),
			),
		);
		const url = typeof source.url === "string" && /^https?:\/\//i.test(source.url) ? source.url : "";
		if (url) {
			evidencePreviewLink.href = url;
			evidencePreviewLink.hidden = false;
		}
	} catch (error) {
		if (generation !== evidencePreviewGeneration || sessionId !== state.sessionId || !evidenceDialog.open) return;
		evidencePreviewTitle.textContent = "暂时无法加载引用材料";
		evidencePreviewText.textContent = "";
		evidencePreviewError.textContent = error?.message || "引用材料加载失败，请稍后重试。";
	}
}

function appendCitationWarning(bubble, citationValidation) {
	bubble.querySelector(".citation-warning")?.remove();
	const validation = asObject(citationValidation);
	if (validation.status !== "invalid") return;
	const invalidIds = Array.isArray(validation.invalidIds) ? validation.invalidIds : [];
	const warning = document.createElement("div");
	warning.className = "citation-warning";
	warning.textContent = invalidIds.length ? `无法定位引用：${invalidIds.join(", ")}` : "部分引用无法定位";
	bubble.appendChild(warning);
}

function formatUsageCount(value) {
	return Number.isFinite(value) && value >= 0 ? new Intl.NumberFormat("zh-CN").format(value) : "—";
}

function formatUsageCost(value) {
	if (!Number.isFinite(value) || value < 0) return "—";
	return `￥${new Intl.NumberFormat("zh-CN", {
		maximumSignificantDigits: 3,
		useGrouping: false,
	}).format(value * USD_TO_CNY_REFERENCE_RATE)}`;
}

function renderComposerUsage({ usage, model, elapsedMs, estimatedOutput, state: usageState = "idle" } = {}) {
	usageStatus.dataset.state = usageState;
	const hasUsage = isRecord(usage);
	const hasCacheRead = hasUsage && Number.isFinite(usage.cacheRead) && usage.cacheRead >= 0;
	const hasCacheWrite = hasUsage && Number.isFinite(usage.cacheWrite) && usage.cacheWrite >= 0;
	const hasInput = hasUsage && Number.isFinite(usage.input) && usage.input >= 0;
	const hasCacheCounters = hasCacheRead && hasCacheWrite;
	const promptTokens = hasCacheCounters && hasInput ? usage.input + usage.cacheRead + usage.cacheWrite : 0;
	const cacheRate =
		hasCacheCounters && hasInput && promptTokens > 0
			? `${((usage.cacheRead / promptTokens) * 100).toFixed(1)}%`
			: "不可用";
	const elapsed = Number.isFinite(elapsedMs) && elapsedMs >= 0 ? `${(elapsedMs / 1000).toFixed(1)} 秒` : "—";
	if (usageState === "running") {
		usageSummary.textContent = `生成中 · ${elapsed}`;
	} else if (hasUsage) {
		usageSummary.textContent = `上轮 · ${formatUsageCount(usage.totalTokens)} token · ${formatUsageCost(usage.cost)} · ${elapsed}`;
	} else {
		usageSummary.textContent = "本轮用量";
	}
	usageFields.input.textContent = hasUsage ? formatUsageCount(usage.input) : "—";
	usageFields.output.textContent = hasUsage
		? formatUsageCount(usage.output)
		: usageState === "running"
			? `约 ${formatUsageCount(estimatedOutput)}`
			: "—";
	usageFields.cacheRead.textContent = hasCacheRead ? formatUsageCount(usage.cacheRead) : "不可用";
	usageFields.cacheWrite.textContent = hasCacheWrite ? formatUsageCount(usage.cacheWrite) : "不可用";
	usageFields.cacheRate.textContent = cacheRate;
	usageFields.total.textContent = hasUsage ? formatUsageCount(usage.totalTokens) : "—";
	usageFields.cost.textContent = hasUsage ? formatUsageCost(usage.cost) : "—";
	usageFields.elapsed.textContent = elapsed;
	usageFields.model.textContent = model || "—";
}

function renderRequestUsage(request, state = "running") {
	const elapsedMs = state === "running" ? Date.now() - request.startedAt : request.elapsedMs;
	renderComposerUsage({
		usage: request.usageSnapshot,
		model: request.model,
		elapsedMs,
		estimatedOutput: Math.ceil(request.streamedText.length / 4),
		state,
	});
}

function stopUsageClock(request) {
	if (request.usageClock !== undefined) {
		clearInterval(request.usageClock);
		request.usageClock = undefined;
	}
}

function startUsageClock(request) {
	// 重复绑定同一请求时先清掉旧计时器，避免切回会话后出现多个计时循环。
	stopUsageClock(request);
	renderRequestUsage(request);
	request.usageClock = setInterval(() => {
		if (isVisibleRequest(request)) renderRequestUsage(request);
	}, 1000);
}

function setMessageStatus(message, status) {
	const normalized = String(status || "").toLowerCase();
	const existing = message.bubble.querySelector(".message-status");
	if (!normalized || normalized === "succeeded") {
		existing?.remove();
		return;
	}
	const statusNode = existing || document.createElement("div");
	statusNode.className = "message-status";
	statusNode.textContent = `\u672a\u5b8c\u6210: ${status}`;
	if (!existing) message.bubble.appendChild(statusNode);
}

function addMessage(text, className, options = {}) {
	workspace.hideWelcome();
	const wrap = document.createElement("div");
	wrap.className = `message ${className}`;
	if (options.entryId) wrap.dataset.entryId = options.entryId;
	if (options.requestId) wrap.dataset.requestId = options.requestId;
	if (options.status) wrap.dataset.status = options.status;

	const avatar = document.createElement("div");
	avatar.className = `avatar ${className === "ai-message" ? "ai" : "user"}`;
	if (className === "ai-message") {
		const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		icon.setAttribute("viewBox", "0 0 32 32");
		icon.setAttribute("aria-hidden", "true");
		const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
		use.setAttribute("href", "#pcb-mark");
		icon.appendChild(use);
		avatar.appendChild(icon);
	} else avatar.textContent = "我";
	wrap.appendChild(avatar);

	const bubble = document.createElement("div");
	bubble.className = "bubble";
	const textNode = document.createElement("div");
	textNode.className = "msg-text";
	if (className === "ai-message") {
		textNode.classList.add("markdown");
		textNode.appendChild(renderMarkdown(text));
	} else {
		textNode.textContent = text;
	}
	bubble.appendChild(textNode);
	if (options.status && options.status !== "succeeded") {
		const status = document.createElement("div");
		status.className = "message-status";
		status.textContent = `\u672a\u5b8c\u6210: ${options.status}`;
		bubble.appendChild(status);
	}
	wrap.appendChild(bubble);
	if (className === "ai-message") {
		appendCitationWarning(bubble, options.citationValidation);
	}
	chatBox.appendChild(wrap);
	scrollToLatest();
	return { wrap, bubble, textNode };
}

function updateAssistant(message, text, { citationValidation, status } = {}) {
	message.textNode.replaceChildren(renderMarkdown(text || ""));
	if (status) message.wrap.dataset.status = status;
	setMessageStatus(message, status);
	appendCitationWarning(message.bubble, citationValidation);
	scrollToLatest();
}

function findRequestMessage(requestId, className) {
	// 请求 ID 只用于精确定位气泡，避免切回会话时重复插入同一条消息。
	for (const node of chatBox.querySelectorAll(`.message.${className}`)) {
		if (node.dataset.requestId === requestId) return node;
	}
	return null;
}

function messageHandle(wrap) {
	return { wrap, bubble: wrap.querySelector(".bubble"), textNode: wrap.querySelector(".msg-text") };
}

function renderLiveRequest(request) {
	// 历史已经落盘的部分直接复用；只补齐缺失的用户气泡并重建助手气泡。
	workspace.hideWelcome();
	if (!findRequestMessage(request.requestId, "user-message") && request.messageText) {
		// 受理后尚未落盘的短暂窗口里，历史中的用户消息可能还没有 requestId。
		const lastUser = Array.from(chatBox.querySelectorAll(".message.user-message")).at(-1);
		if (
			lastUser &&
			!lastUser.dataset.requestId &&
			lastUser.querySelector(".msg-text")?.textContent === request.messageText
		)
			lastUser.dataset.requestId = request.requestId;
		else addMessage(request.messageText, "user-message", { requestId: request.requestId });
	}
	let assistant = findRequestMessage(request.requestId, "ai-message");
	if (!assistant) assistant = addMessage("", "ai-message", { requestId: request.requestId }).wrap;
	request.assistant = messageHandle(assistant);
	updateAssistant(request.assistant, request.streamedText);
}

function renderHistory(messages) {
	clearChat();
	if (!Array.isArray(messages) || !messages.length) {
		renderComposerUsage();
		addWelcome();
		return;
	}
	let latestUsage;
	for (const message of messages) {
		const role = String(message.role || "").toLowerCase();
		const className = role === "user" ? "user-message" : "ai-message";
		const content = messageContent(message);
		const displayContent = content || (message.status ? `请求状态：${message.status}` : "");
		if (!displayContent) continue;
		addMessage(displayContent, className, {
			entryId: message.entryId,
			requestId: message.requestId,
			citationValidation: message.citationValidation,
			// 请求状态只属于助手回答；挂到用户消息上会留下永久的“未完成: running”标签。
			status: role === "assistant" ? message.status : undefined,
		});
		if (role === "assistant" && isRecord(message.usage)) latestUsage = message;
	}
	if (latestUsage)
		renderComposerUsage({
			usage: latestUsage.usage,
			model: latestUsage.model,
			elapsedMs: latestUsage.elapsedMs,
			state: "complete",
		});
	else renderComposerUsage();
	if (!chatBox.children.length) addWelcome();
	state.isFollowing = true;
	scrollToLatest({ restoreFollow: true });
}

function terminalResult(value) {
	const object = asObject(value);
	const candidate = isRecord(object.final) ? object.final : isRecord(object.result) ? object.result : object;
	if (isTerminal(candidate)) return candidate;
	return null;
}

function isTerminal(value) {
	const status = String(asObject(value).status || "").toLowerCase();
	return ["succeeded", "failed", "cancelled", "canceled", "interrupted", "timeout"].includes(status);
}

function renderFinal(request, final) {
	const result = terminalResult(final) || asObject(final);
	const reply = typeof result.reply === "string" ? result.reply : typeof result.text === "string" ? result.text : "";
	const status = String(result.status || "");
	const fallback =
		result.errorCode === "MODEL_CONNECTION_ERROR"
			? "模型服务连接失败，请检查本机网络或代理设置后重试。"
			: result.errorCode
				? `请求状态：${status || "failed"}\n错误：${result.errorCode}`
				: status
					? `请求状态：${status}`
					: "服务未返回回答。";
	updateAssistant(request.assistant, reply || fallback, {
		citationValidation: result.citationValidation,
		status,
	});
	request.usageSnapshot = result.usage || request.usageSnapshot;
	request.model = result.model || request.model;
	request.elapsedMs = result.elapsedMs;
	stopUsageClock(request);
	renderRequestUsage(request, "complete");
	if (status === "succeeded") setRunStatus("已完成");
	else if (status) setRunStatus(`请求状态：${status}`, status !== "cancelled" && status !== "canceled");
	else setRunStatus("");
}

function setActiveRequest(request) {
	state.activeRequest = request;
	setSending(Boolean(request));
}

function clearReconcileTimer(request) {
	if (!request?.reconcileTimer) return;
	clearTimeout(request.reconcileTimer);
	request.reconcileTimer = null;
}

function scheduleReconcile(request) {
	if (!currentRequest(request)) return;
	clearReconcileTimer(request);
	request.reconcileTimer = setTimeout(() => {
		request.reconcileTimer = null;
		void reconcileRequest(request);
	}, RECONCILE_DELAY_MS);
}

function finishRequest(request, final) {
	// 后台请求结束时只更新列表，页面停留在别的会话时不能写它的 DOM。
	if (!currentRequest(request)) return;
	clearReconcileTimer(request);
	stopUsageClock(request);
	state.runs.delete(request.sessionId);
	const visible = isVisibleRequest(request);
	if (state.activeRequest === request) state.activeRequest = null;
	if (visible) {
		// 切回会话时历史渲染可能给用户消息带过“未完成”标签，结束时要一并清掉。
		findRequestMessage(request.requestId, "user-message")?.querySelector(".message-status")?.remove();
		renderFinal(request, final);
		setSending(false);
	}
	void refreshSessions({ preserveSelection: true });
}

async function reconcileRequest(request) {
	// SSE 中断或切回页面后只查询原 requestId；终态到达前按延迟轮询，避免重复提交。
	if (!currentRequest(request)) return;
	try {
		const stateResponse = await api.getRequest(request.sessionId, request.requestId);
		if (!currentRequest(request)) return;
		const final = terminalResult(stateResponse);
		if (final || isTerminal(stateResponse)) {
			finishRequest(request, final || stateResponse);
			return;
		}
		request.connectionLost = true;
		if (isVisibleRequest(request)) {
			setRunStatus("请求仍在服务端运行，可停止或稍后刷新状态");
			setSending(true);
		}
		scheduleReconcile(request);
	} catch (error) {
		if (!currentRequest(request)) return;
		request.connectionLost = true;
		if (isVisibleRequest(request)) setRunStatus(error.message || "无法查询请求状态", true);
		if (error?.status) {
			finishRequest(request, { status: "failed", reply: error.message, errorCode: error.code, sources: [] });
			return;
		}
		if (isVisibleRequest(request)) setSending(true);
		scheduleReconcile(request);
	}
}

function eventStatus(event) {
	const type = String(event?.type || "");
	const payload = asObject(event?.payload);
	const backend = String(payload.backend || payload.toolName || "").toLowerCase();
	const isLocal = backend.includes("local") || backend.includes("\u672c\u5730");
	const isKnowledge = backend.includes("knowledge") || backend.includes("kb") || backend === "ragflow";
	const isWeb =
		backend.includes("web") || backend.includes("network") || backend === "tavily" || backend === "duckduckgo";
	if (type === "tool_completed") {
		const status = String(payload.status || "").toLowerCase();
		if (payload.isError || status === "failed") return "检索服务失败";
		if (status === "no_results") return "检索正常，未找到结果";
		if (status === "degraded" || payload.warningCode) return isLocal ? "已使用本地降级资料" : "检索服务降级";
		if (isWeb) return "联网检索完成";
		if (isKnowledge) return "知识库检索完成";
		if (isLocal) return "本地检索完成";
		return "资料查询完成";
	}
	if (type === "tool_started") {
		if (isWeb) return "正在联网检索";
		if (isKnowledge) return "正在检索知识库";
		if (isLocal) return "正在检索本地资料";
		return "正在查询资料";
	}
	if (type === "context_compacting") return "正在整理上下文";
	if (type === "context_compacted") {
		const status = String(payload.status || "succeeded").toLowerCase();
		if (status === "failed") return "上下文整理失败，历史已保留";
		if (["cancelled", "canceled", "interrupted"].includes(status)) return "上下文整理已中断";
		return "上下文整理完成";
	}
	if (type === "retrying" || type === "summarization_retrying") {
		if (payload.success === true) return "重试完成";
		if (payload.success === false) return "重试失败";
		return payload.attempt ? `正在重试（第 ${payload.attempt} 次）` : "正在重试模型请求";
	}
	if (type === "request_started") return "请求已开始";
	return "";
}

function refreshSessionTitleAfterAcceptedRequest(request) {
	if (request.sessionTitleRefreshStarted) return;
	request.sessionTitleRefreshStarted = true;
	void refreshSessions({ preserveSelection: true });
}

async function sendMessage() {
	// 同一会话同时只允许一个请求；其他会话的运行不阻塞当前会话输入。
	const text = userInput.value.trim();
	if (
		!text ||
		(state.sessionId && state.runs.has(state.sessionId)) ||
		state.loadingSession ||
		state.creatingSession ||
		(state.deletingSessionId && state.deletingSessionId === state.sessionId)
	)
		return;
	let sessionId = state.sessionId;
	if (!sessionId) {
		try {
			await createSession();
			sessionId = state.sessionId;
			if (!sessionId) throw new Error("Session creation returned no session ID");
		} catch (error) {
			setConnection(false, error.message);
			setRunStatus(error.message || "Unable to create a session", true);
			return;
		}
	}

	const requestId = makeRequestId();
	const request = {
		sessionId,
		requestId,
		messageText: text,
		assistant: undefined,
		streamedText: "",
		completedText: "",
		startedAt: Date.now(),
		usageSnapshot: undefined,
		model: undefined,
		controller: new AbortController(),
		cancelling: false,
		connectionLost: false,
	};
	state.runs.set(sessionId, request);
	// 只有目标会话仍是当前视图时才写 DOM；否则请求静默在后台执行。
	if (state.sessionId === sessionId) {
		setActiveRequest(request);
		addMessage(text, "user-message", { requestId });
		request.assistant = addMessage("", "ai-message", { requestId });
		startUsageClock(request);
		setRunStatus("正在请求模型…");
	}
	userInput.value = "";
	resizeUserInput();
	try {
		const result = await api.sendMessage(sessionId, {
			requestId,
			message: text,
			signal: request.controller.signal,
			onEvent: (event) => {
				if (!currentRequest(request)) return;
				// 侧栏标题和知识库状态属于页面级信息，后台请求也要更新标题。
				if (["request_started", "message_delta", "message_completed", "request_finished"].includes(event?.type))
					refreshSessionTitleAfterAcceptedRequest(request);
				const visible = isVisibleRequest(request);
				if (visible) workspace.updateKnowledge(event);
				const status = eventStatus(event);
				if (status && visible) setRunStatus(status);
				if (event?.type === "message_delta") {
					const delta = typeof asObject(event.payload).delta === "string" ? event.payload.delta : "";
					request.streamedText += delta;
					if (visible) {
						updateAssistant(request.assistant, request.streamedText);
						renderRequestUsage(request);
					}
				} else if (event?.type === "usage_snapshot") {
					const payload = asObject(event.payload);
					if (isRecord(payload.usage)) request.usageSnapshot = payload.usage;
					if (typeof payload.model === "string") request.model = payload.model;
					if (visible) renderRequestUsage(request);
				} else if (event?.type === "message_completed") {
					const payload = asObject(event.payload);
					const completed = typeof payload.text === "string" ? payload.text : messageContent(payload);
					if (completed) {
						request.completedText = completed;
						request.streamedText = completed;
						if (visible) {
							updateAssistant(request.assistant, completed);
							renderRequestUsage(request);
						}
						request.streamedText = "";
					}
				} else if (event?.type === "request_finished") {
					const final = window.PcbApi.eventFinalResult(event);
					if (final) finishRequest(request, final);
				}
			},
		});
		if (!currentRequest(request)) return;
		if (result.kind === "status") {
			refreshSessionTitleAfterAcceptedRequest(request);
			if (isVisibleRequest(request)) setRunStatus("请求已在服务端运行，未重复提交");
			await reconcileRequest(request);
			return;
		}
		if (result.final) {
			refreshSessionTitleAfterAcceptedRequest(request);
			finishRequest(request, result.final);
			return;
		}
		refreshSessionTitleAfterAcceptedRequest(request);
		await reconcileRequest(request);
	} catch (error) {
		if (!currentRequest(request)) return;
		if (error?.name === "AbortError") return;
		if (error?.status && error.status < 500) {
			finishRequest(request, { status: "failed", reply: error.message, errorCode: error.code, sources: [] });
			return;
		}
		if (isVisibleRequest(request)) setRunStatus("连接中断，正在查询请求状态…", true);
		await reconcileRequest(request);
	}
}

deleteCancelBtn.addEventListener("click", cancelDeleteSession);
deleteConfirmBtn.addEventListener("click", () => {
	void confirmDeleteSession();
});
deleteDialog.addEventListener("cancel", (event) => {
	// 删除确认只能通过按钮关闭，点击原生遮罩不会触发关闭。
	event.preventDefault();
});
renameForm.addEventListener("submit", (event) => {
	event.preventDefault();
	void renameSession(state.pendingRenameSessionId, renameInput.value);
});
renameCancelBtn.addEventListener("click", () => {
	state.pendingRenameSessionId = null;
	renameDialog.close();
});
renameDialog.addEventListener("cancel", (event) => {
	// 保存进行中不能退出，以免取消按钮造成“改名已撤回”的误解。
	if (state.renamingSessionId) event.preventDefault();
	else state.pendingRenameSessionId = null;
});

async function stopMessage() {
	const request = state.activeRequest;
	if (!request || request.cancelling) return;
	request.cancelling = true;
	setSending(true);
	setRunStatus("正在停止请求…");
	try {
		const response = await api.cancelRequest(request.sessionId, request.requestId);
		if (!currentRequest(request)) return;
		const final = terminalResult(response);
		if (final || isTerminal(response)) finishRequest(request, final || response);
		else {
			request.cancelling = false;
			if (isVisibleRequest(request)) {
				setSending(true);
				setRunStatus("已发送停止请求，等待服务端确认");
			}
			scheduleReconcile(request);
		}
	} catch (error) {
		if (!currentRequest(request)) return;
		request.cancelling = false;
		if (isVisibleRequest(request)) {
			setSending(true);
			setRunStatus(error.message || "停止请求失败", true);
		}
	}
}

function renderSessionList() {
	// 本地运行表提供即时状态，会话列表里的 running 覆盖其他标签页发起的请求。
	const running = new Set(state.runs.keys());
	for (const session of state.sessions) {
		if (session.status === "running") running.add(session.sessionId);
	}
	workspace.renderSessions(
		state.sessions,
		state.sessionId,
		Boolean(state.deletingSessionId || state.renamingSessionId),
		running,
	);
}

function detachActiveRequest() {
	// 只解除视图绑定：后台请求继续流式接收并累积文本，切回时再恢复渲染。
	state.activeRequest = null;
	setSending(false);
}

function abortRun(sessionId) {
	// 会话被删除时本地流必须立即断开，否则删除完成后仍会有迟到事件写回页面。
	const request = state.runs.get(sessionId);
	if (!request) return;
	state.runs.delete(sessionId);
	clearReconcileTimer(request);
	stopUsageClock(request);
	request.controller.abort();
	if (state.activeRequest === request) detachActiveRequest();
}

function showEmptySession() {
	// 删除最后一个会话或首次打开空列表时只准备空白页面，发送消息前再创建后端会话。
	state.viewGeneration += 1;
	detachActiveRequest();
	closeEvidencePreview();
	state.sessionId = null;
	safeStorageRemove(SELECTED_SESSION_KEY);
	sessionTitle.textContent = NEW_SESSION_TITLE;
	setRunStatus("");
	clearChat();
	renderComposerUsage();
	addWelcome();
	renderSessionList();
}

async function refreshSessions({ preserveSelection = false } = {}) {
	const generation = ++state.sessionListGeneration;
	const version = state.sessionListVersion;
	state.loadingSession = true;
	try {
		const response = await api.listSessions({ limit: 100 });
		if (generation !== state.sessionListGeneration || version !== state.sessionListVersion) return false;
		state.sessions = Array.isArray(response.sessions) ? response.sessions : [];
		setConnection(true, `${state.sessions.length} 个会话`);
		renderSessionList();
		const current = state.sessions.find((session) => session.sessionId === state.sessionId);
		if (current) sessionTitle.textContent = sessionDisplayTitle(current);
		if (preserveSelection) return true;
		const stored = safeStorageGet(SELECTED_SESSION_KEY);
		const selected = state.sessions.find((session) => session.sessionId === stored) || state.sessions[0];
		if (selected) await selectSession(selected.sessionId);
		else showEmptySession();
		return true;
	} catch (error) {
		if (generation !== state.sessionListGeneration) return false;
		setConnection(false, error.message || "无法加载会话列表");
		setRunStatus("服务不可达，请确认后端已启动", true);
		return false;
	} finally {
		if (generation === state.sessionListGeneration && !state.creatingSession) state.loadingSession = false;
	}
}

async function createSession() {
	if (state.creatingSession) return;
	state.creatingSession = true;
	state.loadingSession = true;
	try {
		state.viewGeneration += 1;
		// 新建会话只切换视图，其他会话仍在后台生成。
		detachActiveRequest();
		closeEvidencePreview();
		const created = await api.createSession();
		if (!created.sessionId) throw new Error("服务未返回会话 ID");
		state.sessionId = created.sessionId;
		safeStorageSet(SELECTED_SESSION_KEY, state.sessionId);
		sessionTitle.textContent = sessionDisplayTitle(created);
		setRunStatus("");
		clearChat();
		renderComposerUsage();
		addWelcome();
		await refreshSessions({ preserveSelection: true });
	} finally {
		state.creatingSession = false;
		state.loadingSession = false;
	}
}

async function selectSession(sessionId) {
	if (!sessionId) return;
	// 切换会话只解绑旧视图，不断开旧请求的流；旧请求在后台继续累积回答。
	const generation = state.viewGeneration + 1;
	state.viewGeneration = generation;
	detachActiveRequest();
	closeEvidencePreview();
	state.sessionId = sessionId;
	safeStorageSet(SELECTED_SESSION_KEY, sessionId);
	state.loadingSession = true;
	const sessionListVersion = state.sessionListVersion;
	const isCurrentView = () => state.sessionId === sessionId && state.viewGeneration === generation;
	renderSessionList();
	clearChat();
	renderComposerUsage();
	setRunStatus("正在恢复会话…");
	try {
		const [session, history] = await Promise.all([
			api.getSession(sessionId),
			api.getMessages(sessionId, { limit: 100 }),
		]);
		if (!isCurrentView()) return;
		const latestSession = state.sessions.find((item) => item.sessionId === sessionId);
		sessionTitle.textContent =
			state.sessionListVersion !== sessionListVersion && latestSession
				? sessionDisplayTitle(latestSession)
				: sessionDisplayTitle(session);
		renderHistory(history.messages);
		setConnection(true, "会话已恢复");
		// 本页面仍在接收的流优先；否则按服务端的活动请求重建轮询。
		let live = state.runs.get(sessionId);
		if (!live && session.activeRequestId) {
			live = {
				sessionId,
				requestId: session.activeRequestId,
				messageText: "",
				assistant: undefined,
				streamedText: "",
				completedText: "",
				startedAt: Date.now(),
				usageSnapshot: undefined,
				model: undefined,
				controller: new AbortController(),
				cancelling: false,
				connectionLost: true,
			};
			state.runs.set(sessionId, live);
		}
		if (live) {
			setActiveRequest(live);
			renderLiveRequest(live);
			startUsageClock(live);
			setRunStatus(live.connectionLost ? "会话中有运行中的请求，正在查询状态…" : "正在生成回答…");
			if (live.connectionLost) await reconcileRequest(live);
		} else setRunStatus("");
		renderSessionList();
	} catch (error) {
		if (!isCurrentView()) return;
		setConnection(false, error.message || "无法恢复会话");
		setRunStatus(error.message || "无法恢复会话", true);
		clearChat();
		addMessage("无法恢复此会话，请刷新列表后重试。", "ai-message");
	} finally {
		if (isCurrentView()) state.loadingSession = false;
	}
}

function requestRenameSession(sessionId) {
	const session = state.sessions.find((item) => item.sessionId === sessionId);
	if (!session || state.renamingSessionId || state.deletingSessionId) return;
	state.pendingRenameSessionId = sessionId;
	renameInput.value = sessionDisplayTitle(session);
	renameError.textContent = "";
	renameDialog.showModal();
}

async function renameSession(sessionId, requestedTitle) {
	const session = state.sessions.find((item) => item.sessionId === sessionId);
	if (!session || state.renamingSessionId || state.deletingSessionId) return false;
	const title = normalizeSessionTitle(requestedTitle);
	if (!title) {
		renameError.textContent = "会话标题不能为空";
		setRunStatus("会话标题不能为空", true);
		return false;
	}
	if (Array.from(title).length > MAX_SESSION_TITLE_LENGTH) {
		renameError.textContent = `会话标题不能超过${MAX_SESSION_TITLE_LENGTH}个字符`;
		setRunStatus(`会话标题不能超过${MAX_SESSION_TITLE_LENGTH}个字符`, true);
		return false;
	}
	state.renamingSessionId = sessionId;
	renameError.textContent = "";
	renameSaveBtn.disabled = true;
	renameCancelBtn.disabled = true;
	state.sessionListVersion += 1;
	renderSessionList();
	try {
		const updated = await api.renameSession(sessionId, title);
		state.sessionListVersion += 1;
		const updatedTitle = normalizeSessionTitle(updated.title) || title;
		state.sessions = state.sessions.map((item) =>
			item.sessionId === sessionId ? { ...item, ...updated, sessionId, title: updatedTitle } : item,
		);
		if (state.sessionId === sessionId) sessionTitle.textContent = updatedTitle;
		if (state.pendingRenameSessionId === sessionId) {
			state.pendingRenameSessionId = null;
			renameDialog.close();
		}
		renderSessionList();
		setRunStatus("");
		return true;
	} catch (error) {
		renameError.textContent = error.message || "会话重命名失败";
		setRunStatus(error.message || "会话重命名失败", true);
		return false;
	} finally {
		if (state.renamingSessionId === sessionId) state.renamingSessionId = null;
		renameSaveBtn.disabled = false;
		renameCancelBtn.disabled = false;
		renderSessionList();
	}
}

function closeDeleteDialog() {
	state.pendingDeleteSessionId = null;
	if (deleteDialog.open) deleteDialog.close();
}

function requestDeleteSession(sessionId) {
	const session = state.sessions.find((item) => item.sessionId === sessionId);
	if (!session || state.deletingSessionId || state.renamingSessionId) return false;
	state.pendingDeleteSessionId = sessionId;
	deleteDialogMessage.textContent = `删除“${sessionDisplayTitle(session)}”及其关联消息后不可恢复。`;
	deleteDialog.showModal();
	return true;
}

function cancelDeleteSession() {
	closeDeleteDialog();
}

async function confirmDeleteSession() {
	const sessionId = state.pendingDeleteSessionId;
	if (!sessionId || state.deletingSessionId) return false;
	closeDeleteDialog();
	return deleteSession(sessionId);
}

async function deleteSession(sessionId) {
	if (!sessionId || state.deletingSessionId) return false;
	const wasCurrent = state.sessionId === sessionId;
	// 删除接口会在服务端取消请求；本地无论是否可见都要断开该会话的流，避免迟到事件写回页面。
	abortRun(sessionId);
	if (wasCurrent) {
		state.viewGeneration += 1;
		state.loadingSession = false;
	}
	state.deletingSessionId = sessionId;
	state.sessionListVersion += 1;
	renderSessionList();
	setRunStatus("正在删除会话…");
	try {
		await api.deleteSession(sessionId);
		state.sessionListVersion += 1;
		state.sessions = state.sessions.filter((session) => session.sessionId !== sessionId);
		const shouldNavigate = state.sessionId === sessionId;
		if (shouldNavigate) {
			state.sessionId = null;
			safeStorageRemove(SELECTED_SESSION_KEY);
		}
		renderSessionList();
		await refreshSessions({ preserveSelection: true });
		if (shouldNavigate && state.sessionId === null) {
			const next = state.sessions[0];
			if (next) await selectSession(next.sessionId);
			else showEmptySession();
		}
		if (!state.activeRequest) setRunStatus("");
		return true;
	} catch (error) {
		const message = error.message || "会话删除失败，可重试";
		const shouldRestore = wasCurrent && state.sessionId === sessionId;
		if (shouldRestore) {
			await selectSession(sessionId);
			if (state.sessionId === sessionId) setRunStatus(message, true);
		} else setRunStatus(message, true);
		renderSessionList();
		return false;
	} finally {
		if (state.deletingSessionId === sessionId) state.deletingSessionId = null;
		renderSessionList();
	}
}

newSessionBtn.addEventListener("click", () => {
	if (workspace.narrowScreen.matches) workspace.setCollapsed(true);
	void createSession().catch((error) => {
		setConnection(false, error.message);
		setRunStatus(error.message || "创建会话失败", true);
	});
});
refreshSessionsBtn.addEventListener("click", () => {
	void refreshSessions({ preserveSelection: false });
});
sendBtn.addEventListener("click", () => void sendMessage());
stopBtn.addEventListener("click", () => void stopMessage());

usageDetails.addEventListener("pointerenter", (event) => {
	if (event.pointerType !== "mouse") return;
	usagePointerInside = true;
	usageDetails.open = true;
});
usageDetails.addEventListener("pointerleave", (event) => {
	if (event.pointerType !== "mouse") return;
	usagePointerInside = false;
	if (!usageDetails.contains(document.activeElement)) usageDetails.open = false;
});
usageDetails.addEventListener("focusin", () => {
	usageDetails.open = true;
});
usageDetails.addEventListener("focusout", (event) => {
	if (!usagePointerInside && !usageDetails.contains(event.relatedTarget)) usageDetails.open = false;
});
usageDetails.addEventListener("keydown", (event) => {
	if (event.key === "Escape") usageDetails.open = false;
});
usageSummary.addEventListener("click", (event) => {
	if (usagePointerInside) event.preventDefault();
});

chatBox.addEventListener("scroll", updateFollowState, { passive: true });
chatBox.addEventListener("wheel", releaseFollowOnUserInput, { passive: true });
chatBox.addEventListener("touchstart", releaseFollowOnUserInput, { passive: true });
chatBox.addEventListener("pointerdown", releaseFollowOnUserInput, { passive: true });
if (jumpToLatestButton) {
	jumpToLatestButton.addEventListener("click", () => scrollToLatest({ restoreFollow: true }));
}
chatBox.addEventListener("click", (event) => {
	const trigger = event.target?.closest?.("[data-preview-evidence]");
	if (trigger && chatBox.contains(trigger)) void openEvidencePreview(trigger.dataset.evidenceId);
});
evidencePreviewClose.addEventListener("click", closeEvidencePreview);
evidenceDialog.addEventListener("close", () => {
	evidencePreviewGeneration += 1;
});
if (composerRegion && typeof ResizeObserver === "function") {
	new ResizeObserver(updateChatBottomPadding).observe(composerRegion);
}

userInput.addEventListener("keydown", (event) => {
	if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
		event.preventDefault();
		void sendMessage();
	}
});

userInput.addEventListener("input", () => {
	resizeUserInput();
});

resizeUserInput();
updateChatBottomPadding();

window.PcbClientController = Object.freeze({
	state,
	refreshSessions,
	selectSession,
	createSession,
	requestRenameSession,
	renameSession,
	requestDeleteSession,
	cancelDeleteSession,
	confirmDeleteSession,
	sendMessage,
	stopMessage,
	parseSourceKind: sourceKind,
	formatEventStatus: eventStatus,
	makeRequestId,
});

addWelcome();
updateFollowState();
void refreshSessions();
