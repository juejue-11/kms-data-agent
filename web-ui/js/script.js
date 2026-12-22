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
const capabilitySelector = document.getElementById("capability-selector");
const attachmentInput = document.getElementById("attachment-input");
const attachmentList = document.getElementById("attachment-list");
const fileError = document.getElementById("file-error");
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
const caseContext = document.getElementById("chat-case-context");
const caseContextName = document.getElementById("chat-case-name");
const caseContextValidation = document.getElementById("chat-case-validation");
const caseContextLink = document.getElementById("chat-case-link");
const hypothesisDialog = document.getElementById("case-hypothesis-dialog");
const hypothesisForm = document.getElementById("case-hypothesis-form");
const hypothesisTarget = document.getElementById("case-hypothesis-target");
const hypothesisSources = document.getElementById("case-hypothesis-sources");
const hypothesisError = document.getElementById("case-hypothesis-error");
const hypothesisSave = document.getElementById("case-hypothesis-save");
const hypothesisCancel = document.getElementById("case-hypothesis-cancel");
const launchParams = new URLSearchParams(location.search);
const launchCaseId = launchParams.get("caseId");
const launchCaseView = launchParams.get("caseView");

const SELECTED_SESSION_KEY = "pcb.selectedSessionId";
const NEW_SESSION_TITLE = "新会话";
const MAX_SESSION_TITLE_LENGTH = 100;
const STANDARD_COMPARISON_CAPABILITY = "standard_comparison";

let renderTools;
const state = {
	files: new Map(),
	sessionId: null,
	caseId: null,
	caseRecord: null,
	sessions: [],
	viewGeneration: 0,
	// runs 以 sessionId 为键保存本页面所有进行中的请求，activeRequest 只是其中绑定到当前视图的那个。
	runs: new Map(),
	// 能力选择按会话隔离，切换会话时不会把当前能力带到另一条对话。
	capabilities: new Map(),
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
let hypothesisDraft;

const RECONCILE_DELAY_MS = 1500;

const workspace = new window.PcbWorkspace({
	onSelect: (sessionId) => void selectSession(sessionId),
	onRename: requestRenameSession,
	onDelete: requestDeleteSession,
	sessionTitle: sessionDisplayTitle,
	onExample: (question) => {
		// 示例先填入输入框，已有草稿时保留原文。
		if (state.activeRequest || state.loadingSession || state.creatingSession || state.deletingSessionId) return;
		if (!userInput.value.trim()) userInput.value = question;
		storeComposerDraft();
		resizeUserInput();
		userInput.focus();
	},
});

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asObject(value) {
	return isRecord(value) ? value : {};
}

function draftKey() {
	return `pcb.chatDraft.${state.sessionId || state.caseId || "new"}`;
}

function storeComposerDraft(key = draftKey(), text = userInput.value) {
	try {
		if (text) sessionStorage.setItem(key, text);
		else sessionStorage.removeItem(key);
	} catch {
		// 会话存储不可用时仍可正常发送消息。
	}
}

function restoreComposerDraft() {
	if (fileError) fileError.textContent = "";
	try {
		userInput.value = sessionStorage.getItem(draftKey()) || "";
	} catch {
		userInput.value = "";
	}
	resizeUserInput();
}

function capabilityKey(sessionId = state.sessionId) {
	return sessionId || "new";
}

function currentCapability(sessionId = state.sessionId) {
	return state.capabilities.get(capabilityKey(sessionId)) || null;
}

function updateComposerPlaceholder() {
	if (currentCapability() === STANDARD_COMPARISON_CAPABILITY) {
		userInput.placeholder = "粘贴客户标准，或补充料号、图纸和适用等级…";
		return;
	}
	userInput.placeholder = state.caseId ? "查询本批记录，或询问证据和下一步验证…" : "描述你遇到的 PCB 异常现象…";
}

// 顶栏与输入区共用同一会话的能力状态，切换时保留草稿和历史消息。
function syncReviewMode(selected) {
	const url = new URL(location.href);
	if (selected) url.searchParams.set("mode", "review");
	else url.searchParams.delete("mode");
	if (url.href !== location.href) history.replaceState(null, "", url);

	window.PcbModuleNavigation?.syncLocation();
	userInput.setAttribute("aria-label", selected ? "客户规格要求" : "描述 PCB 异常现象");
	if (chatBox.querySelector(".welcome")) {
		workspace.hideWelcome();
		addWelcome();
	}
}

function renderCapabilitySelection() {
	const capability = currentCapability();
	const selected = capability === STANDARD_COMPARISON_CAPABILITY;
	syncReviewMode(selected);
	renderAttachments();
	renderTools?.();
	capabilitySelector?.setAttribute("aria-pressed", String(selected));
	updateComposerPlaceholder();
}

function setCapabilityForCurrent(capability) {
	const key = capabilityKey();
	state.capabilities.set(key, capability === STANDARD_COMPARISON_CAPABILITY ? capability : null);
	renderCapabilitySelection();
}

function movePendingCapability(sessionId) {
	if (!sessionId || !state.capabilities.has("new")) return;
	state.capabilities.set(sessionId, state.capabilities.get("new"));
	state.capabilities.delete("new");
}

function casePage(caseId, view = "analysis") {
	const params = new URLSearchParams({ caseId });
	if (view !== "overview") params.set("view", view);
	return `/cases?${params}`;
}

function clearLaunchCaseUrl() {
	if (!location.search || !new URLSearchParams(location.search).has("caseId")) return;
	history.replaceState(null, "", "/");
	window.PcbModuleNavigation.syncLocation();
}

async function loadCaseContext(caseId, generation = state.viewGeneration) {
	state.caseId = caseId || null;
	state.caseRecord = null;
	caseContextValidation.hidden = true;
	caseContext.hidden = !caseId;
	updateComposerPlaceholder();
	if (!caseId) return;

	const view =
		caseId === launchCaseId &&
		["overview", "evidence", "analysis", "query", "actions", "reports"].includes(launchCaseView)
			? launchCaseView
			: "analysis";
	caseContextName.textContent = "正在载入当前案件…";
	caseContextLink.href = casePage(caseId, view);
	try {
		// 与案件工作台共用进度规则，受理阶段不提前提示效果验证。
		const [record, { stageName, progressLabel }] = await Promise.all([
			api.getCase(caseId),
			import("/cases/js/workflow.js"),
		]);
		if (generation !== state.viewGeneration) return;
		state.caseRecord = record;
		renderTools?.();
		caseContextName.textContent = `${record.customer || "未填写客户"} · ${record.title || "未命名案件"}`;
		caseContextValidation.textContent = `${stageName(record.stage)} · ${progressLabel(record)}`;
		caseContextValidation.hidden = false;
	} catch {
		if (generation === state.viewGeneration) caseContextName.textContent = "案件无法打开。请返回工作台核对案件。";
	}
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

function sessionLoadError(error) {
	return error.code === "UNAUTHENTICATED"
		? "访问身份验证失败，请使用原来的访问地址，或联系管理员恢复访问。"
		: "会话加载失败，请刷新对话列表后重试。";
}

function setRunStatus(text = "", isError = false) {
	runStatus.textContent = text;
	runStatus.classList.toggle("error", isError);
}

function setSending(sending) {
	sendBtn.disabled = sending;
	userInput.disabled = sending;
	renderTools?.();
	stopBtn.hidden = !sending;
	stopBtn.disabled = Boolean(state.activeRequest?.cancelling);
	sendBtn.dataset.sending = String(sending);
	sendBtn.setAttribute("aria-label", sending ? "正在生成回答" : "发送消息");
	chatBox.setAttribute("aria-busy", String(sending));
	if (capabilitySelector) capabilitySelector.disabled = sending;
	renderAttachments();
}

// 未发送的附件仅留在当前页面的会话草稿里，选择时不上传。
function renderAttachments() {
	if (!attachmentList) return;
	attachmentList.replaceChildren();
	const key = capabilityKey();
	const files = state.files.get(key) || [];
	for (const file of files) {
		const remove = document.createElement("button");
		remove.type = "button";
		remove.disabled = userInput.disabled;
		remove.textContent = `${file.name}  ×`;
		remove.setAttribute("aria-label", `移除 ${file.name}`);
		remove.addEventListener("click", () => {
			state.files.set(
				key,
				files.filter((item) => item !== file),
			);
			fileError.textContent = "";
			renderAttachments();
		});
		attachmentList.appendChild(remove);
	}
}
function selectFiles() {
	if (!userInput.disabled) attachmentInput?.click();
}
document.getElementById("attachment-button")?.addEventListener("click", selectFiles);
attachmentInput?.addEventListener("change", () => {
	const key = capabilityKey();
	const files = [...(state.files.get(key) || []), ...attachmentInput.files];
	attachmentInput.value = "";
	if (files.length > 3 || files.reduce((size, file) => size + file.size, 0) > 8 * 1024 * 1024) {
		fileError.textContent = "最多 3 个文件，合计不超过 8 MB。";
		return;
	}
	if (files.some((file) => !file.size || !/[.](txt|md|markdown|csv|tsv|docx|xlsx|pdf)$/i.test(file.name))) {
		fileError.textContent = "请选择非空文本、表格、Word 或文字版 PDF。";
		return;
	}
	fileError.textContent = "";
	state.files.set(key, files);
	renderAttachments();
	userInput.focus();
});
function encodeAttachment(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve({ name: file.name, base64: String(reader.result).split(",")[1] });
		reader.onerror = () => reject(Object.assign(new Error("文件读取失败，请重新选择。"), { status: 400 }));
		reader.readAsDataURL(file);
	});
}

// 等待状态属于本轮助手气泡，正文和终态到达时随文本节点一起替换。
function showThinking(request, label = "正在思考") {
	request.phase = label;
	if (!isVisibleRequest(request) || !request.assistant || request.streamedText || request.completedText) return;
	const node = request.assistant.textNode;
	const existing = node.querySelector(".thinking-label");
	if (existing) {
		existing.textContent = label;
		return;
	}
	const indicator = document.createElement("div");
	indicator.className = "assistant-thinking";
	indicator.setAttribute("role", "status");
	const title = document.createElement("span");
	title.className = "thinking-label";
	title.textContent = label;
	indicator.appendChild(title);
	for (let i = 0; i < 3; i++) {
		const dot = document.createElement("i");
		dot.setAttribute("aria-hidden", "true");
		indicator.appendChild(dot);
	}
	node.replaceChildren(indicator);
	scrollToLatest();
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

function scrollToLatest({ restoreFollow = false, comparisonMessage } = {}) {
	if (restoreFollow) state.isFollowing = true;
	if (!state.isFollowing) {
		updateJumpToLatestButton();
		return;
	}
	chatBox.scrollTo({ top: chatBox.scrollHeight, behavior: "auto" });
	if (comparisonMessage) {
		const offset = comparisonMessage.getBoundingClientRect().top - chatBox.getBoundingClientRect().top;
		// 较长的清单完成后停在标题；较短的回复仍沿用对话的滚动位置。
		if (offset < 12) chatBox.scrollTo({ top: chatBox.scrollTop + offset - 12, behavior: "auto" });
	}
	updateFollowState();
}

function releaseFollowOnUserInput() {
	state.isFollowing = false;
	updateJumpToLatestButton();
}

function resizeUserInput() {
	renderTools?.();
	userInput.style.height = "auto";
	const nextHeight = Math.max(MIN_INPUT_HEIGHT_PX, Math.min(userInput.scrollHeight, MAX_INPUT_HEIGHT_PX));
	userInput.style.height = `${nextHeight}px`;
	userInput.style.overflowY = userInput.scrollHeight > MAX_INPUT_HEIGHT_PX ? "auto" : "hidden";
	updateChatBottomPadding();
}

function updateChatBottomPadding() {
	if (!composerRegion) return;
	const reservedHeight = Math.ceil(composerRegion.offsetHeight) + 12;
	chatBox.style.setProperty("--chat-composer-space", `${reservedHeight}px`);
	if (state.isFollowing) scrollToLatest();
}

function addWelcome() {
	const template = state.caseId ? "case-welcome-template" : "welcome-template";
	workspace.showWelcome(currentCapability() === STANDARD_COMPARISON_CAPABILITY ? "review-welcome-template" : template);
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
	if (sourceType === "case") return "case";
	if (sourceType === "case_record") return "case-record";
	return "unknown";
}

function sourceKindLabel(source) {
	if (source?.caseSourceKind === "measure") return "措施记录";
	if (source?.caseSourceKind === "extracted") return "机器提取 · 待核对";
	if (source?.caseSourceKind === "original") return "原文记录";
	const labels = { kb: "知识库", local: "本地降级", web: "网络", case: "案件证据", unknown: "来源" };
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
			source.location || (source.page == null ? "" : `第 ${source.page} 页`),
			source.businessTime,
		]
			.filter(Boolean)
			.join(" · ");
		evidencePreviewText.replaceChildren(
			window.renderEvidenceMarkdown(
				typeof source.text === "string" ? source.text : "没有可展示的证据片段。",
				sourceTitle(source),
			),
		);
		const url =
			typeof source.url === "string" &&
			(/^https?:\/\//i.test(source.url) ||
				((kind === "case" || kind === "case-record") && /^\/(?:cases\?|api\/cases\/)/.test(source.url)))
				? source.url
				: "";
		if (url) {
			evidencePreviewLink.href = url;
			evidencePreviewLink.textContent = kind === "case" ? "查看案件来源" : "打开原始来源";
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
	const warning = document.createElement("div");
	warning.className = "citation-warning";
	warning.textContent = "部分引用无法核对，请查看其余来源。";
	bubble.appendChild(warning);
}

function labelCaseCitations(bubble, sources, citationValidation) {
	const byId = new Map((sources || []).map((source) => [source.evidenceId, source]));
	const invalidIds = new Set(citationValidation?.invalidIds);
	for (const button of bubble.querySelectorAll(".citation-link")) {
		const id = button.dataset.evidenceId;
		if (invalidIds.has(id)) {
			button.replaceWith(document.createTextNode("（引用无法核对）"));
			continue;
		}
		const source = byId.get(id);
		if (!source?.caseSourceKind) continue;
		button.classList.add("citation-kind");
		button.textContent = sourceKindLabel(source);
		button.title = sourceTitle(source);
		button.setAttribute("aria-label", `查看${button.textContent}：${sourceTitle(source)}`);
	}
}

function answerSection(bubble, title) {
	const heading = Array.from(bubble.querySelectorAll(".msg-text :is(h1,h2,h3,h4)")).find(
		(item) => item.textContent.trim() === title,
	);
	if (!heading) return "";
	const paragraphs = [];
	for (
		let element = heading.nextElementSibling;
		element && !/^H[1-6]$/.test(element.tagName);
		element = element.nextElementSibling
	) {
		const copy = element.cloneNode(true);
		for (const citation of copy.querySelectorAll("[data-preview-evidence]")) citation.remove();
		paragraphs.push(copy.textContent.trim());
	}
	return paragraphs.filter(Boolean).join("\n");
}

function addCaseHypothesisAction(bubble, text, requestId) {
	if (
		!state.caseRecord ||
		!requestId ||
		!text?.trim() ||
		bubble.querySelector(".save-case-hypothesis, .saved-case-hypothesis")
	)
		return;
	if (
		state.caseRecord.hypotheses.some(
			(item) => item.sourceSessionId === state.sessionId && item.sourceRequestId === requestId,
		)
	) {
		bubble.append(caseHypothesisLink(state.caseId));
		return;
	}
	const button = document.createElement("button");
	button.type = "button";
	button.className = "save-case-hypothesis";
	button.textContent = "保存为待验证假设";
	button.addEventListener("click", () => void previewCaseHypothesis(bubble, requestId));
	bubble.append(button);
}

function caseHypothesisLink(caseId) {
	const link = document.createElement("a");
	link.className = "saved-case-hypothesis";
	link.href = casePage(caseId);
	link.textContent = "查看已保存的假设";
	return link;
}

async function previewCaseHypothesis(bubble, requestId) {
	if (!state.caseRecord || hypothesisDialog.open) return;
	const { caseRecord, sessionId } = state;
	const draft = { caseId: caseRecord.id, sessionId, requestId };
	hypothesisDraft = draft;
	hypothesisForm.reset();
	hypothesisError.textContent = "";
	hypothesisTarget.textContent = `案件 · ${caseRecord.title}`;
	hypothesisForm.elements.rationale.value = answerSection(bubble, "待验证假设").slice(0, 3000);
	hypothesisForm.elements.check.value = answerSection(bubble, "下一步验证").slice(0, 3000);
	for (const element of hypothesisSources.querySelectorAll("label, p")) element.remove();
	const message = document.createElement("p");
	message.textContent = "正在读取回答引用…";
	hypothesisSources.append(message);
	hypothesisSave.disabled = true;
	hypothesisDialog.showModal();

	// 只预选本条回答实际引用的、仍在案件中的正式证据。
	const ids = new Set(
		Array.from(bubble.querySelectorAll("[data-preview-evidence]"), (node) => node.dataset.evidenceId),
	);
	const references = await Promise.allSettled(Array.from(ids, (id) => api.getEvidence(sessionId, id)));
	if (hypothesisDraft !== draft || !hypothesisDialog.open) return;
	const citedIds = new Set(
		references.flatMap((result) =>
			result.status === "fulfilled" && result.value.caseEvidenceId ? [result.value.caseEvidenceId] : [],
		),
	);
	const available = caseRecord.evidence.filter((evidence) => citedIds.has(evidence.id));
	if (available.length) {
		message.remove();
		for (const evidence of available) {
			const label = document.createElement("label");
			const checkbox = document.createElement("input");
			checkbox.type = "checkbox";
			checkbox.name = "supportIds";
			checkbox.value = evidence.id;
			checkbox.checked = true;
			label.append(checkbox, [evidence.title, evidence.location].filter(Boolean).join(" · "));
			hypothesisSources.append(label);
		}
	} else {
		message.textContent = "本次回答暂无可关联的案件证据。";
	}
	hypothesisSave.disabled = false;
}

hypothesisCancel.addEventListener("click", () => hypothesisDialog.close());
hypothesisDialog.addEventListener("cancel", (event) => {
	if (hypothesisCancel.disabled) event.preventDefault();
});
hypothesisDialog.addEventListener("close", () => {
	hypothesisDraft = undefined;
});
hypothesisForm.addEventListener("submit", async (event) => {
	event.preventDefault();
	if (!hypothesisDraft || hypothesisSave.disabled) return;
	const { caseId, sessionId, requestId } = hypothesisDraft;
	const data = new FormData(hypothesisForm);
	hypothesisError.textContent = "";
	hypothesisSave.disabled = true;
	hypothesisCancel.disabled = true;
	try {
		const saved = await api.saveCaseHypothesis(caseId, {
			sessionId,
			requestId,
			title: data.get("title"),
			category: data.get("category"),
			rationale: data.get("rationale"),
			check: data.get("check"),
			supportIds: data.getAll("supportIds"),
		});
		hypothesisDialog.close();
		if (!state.caseRecord.hypotheses.some((item) => item.id === saved.id)) state.caseRecord.hypotheses.push(saved);
		setRunStatus("已保存为待验证假设");
		caseContextLink.href = casePage(caseId);
		const action = findRequestMessage(requestId, "ai-message")?.querySelector(".save-case-hypothesis");
		action?.replaceWith(caseHypothesisLink(caseId));
	} catch (error) {
		hypothesisError.textContent = error.status === 409 ? error.message : "假设保存失败，请核对案件和来源后重试。";
	} finally {
		hypothesisSave.disabled = false;
		hypothesisCancel.disabled = false;
	}
});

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
	renderTools?.();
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
	statusNode.textContent = normalized === "cancelled" ? "已停止" : "未完成";
	if (!existing) message.bubble.appendChild(statusNode);
}

function capabilityMarkerText(capability, role) {
	if (capability !== STANDARD_COMPARISON_CAPABILITY) return "";
	return role === "assistant" ? "已使用标准比对" : "使用标准比对";
}

function setMessageCapability(message, capability, role) {
	message.bubble.querySelector(".message-capability")?.remove();
	const text = capabilityMarkerText(capability, role);
	if (!text) return;
	const marker = document.createElement("div");
	marker.className = "message-capability";
	marker.dataset.capability = capability;
	const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	icon.setAttribute("viewBox", "0 0 24 24");
	icon.setAttribute("aria-hidden", "true");
	const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
	use.setAttribute("href", "#icon-document");
	icon.appendChild(use);
	const label = document.createElement("span");
	label.textContent = text;
	marker.append(icon, label);
	message.bubble.insertBefore(marker, message.bubble.firstChild);
}

function setStandardComparison(message, standardComparison, options = {}) {
	const { bubble, textNode } = message;
	bubble.querySelector(".standard-comparison")?.remove();
	const previousAnalysis = bubble.querySelector(".standard-comparison-analysis");
	if (previousAnalysis) {
		bubble.insertBefore(textNode, previousAnalysis);
		previousAnalysis.remove();
	}
	textNode.hidden = false;
	const card = window.PcbStandardComparison?.render(standardComparison, {
		sources: options.sources,
		citationValidation: options.citationValidation,
		sourceTitle,
	});
	if (!card) return;
	bubble.insertBefore(card, textNode);
	// 清单是主要结果，原回复仍可展开查看其中的计算过程和工序建议。
	if (!textNode.textContent.trim()) {
		textNode.hidden = true;
		return card;
	}
	const analysis = document.createElement("details");
	analysis.className = "standard-comparison-analysis";
	const summary = document.createElement("summary");
	summary.textContent = "查看原始分析";
	bubble.insertBefore(analysis, textNode);
	analysis.append(summary, textNode);
	return card;
}

async function copyStandardComparison(button) {
	const card = button.closest(".standard-comparison");
	const text = card?.dataset.copyText || "";
	if (!card || !text) return;
	const originalLabel = button.textContent;
	try {
		if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
		else {
			const textarea = document.createElement("textarea");
			textarea.value = text;
			textarea.setAttribute("readonly", "true");
			textarea.style.position = "fixed";
			textarea.style.opacity = "0";
			document.body.appendChild(textarea);
			textarea.select();
			const copied = document.execCommand("copy");
			textarea.remove();
			if (!copied) throw new Error("copy unavailable");
		}
		button.textContent = "已复制";
	} catch {
		button.textContent = "复制失败";
	} finally {
		window.setTimeout(() => {
			if (button.isConnected) button.textContent = originalLabel;
		}, 1600);
	}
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
	if (className === "user-message")
		for (const name of options.attachments || []) {
			const item = document.createElement("div");
			item.className = "chat-file-name";
			item.textContent = name;
			bubble.appendChild(item);
		}
	if (className === "user-message" && options.process) {
		const marker = document.createElement("div");
		marker.className = "message-capability";
		marker.textContent = `发生工序 · ${options.process}`;
		bubble.appendChild(marker);
	}
	bubble.appendChild(textNode);
	if (options.capability)
		setMessageCapability({ bubble, textNode }, options.capability, className === "ai-message" ? "assistant" : "user");
	if (className === "ai-message" && options.standardComparison && options.status !== "failed")
		setStandardComparison({ bubble, textNode }, options.standardComparison, options);
	if (options.status && options.status !== "succeeded") {
		const status = document.createElement("div");
		status.className = "message-status";
		status.textContent = options.status === "cancelled" ? "已停止" : "未完成";
		bubble.appendChild(status);
	}
	wrap.appendChild(bubble);
	if (className === "ai-message") {
		appendCitationWarning(bubble, options.citationValidation);
		labelCaseCitations(bubble, options.sources, options.citationValidation);
		if (options.status === "succeeded") addCaseHypothesisAction(bubble, text, options.requestId);
	}
	chatBox.appendChild(wrap);
	scrollToLatest();
	return { wrap, bubble, textNode };
}

function updateAssistant(message, text, { citationValidation, sources, status, capability, standardComparison } = {}) {
	message.textNode.replaceChildren(renderMarkdown(text || ""));
	setMessageCapability(message, capability, "assistant");
	const card = setStandardComparison(message, standardComparison, { citationValidation, sources });
	if (status) message.wrap.dataset.status = status;
	setMessageStatus(message, status);
	appendCitationWarning(message.bubble, citationValidation);
	labelCaseCitations(message.bubble, sources, citationValidation);
	if (status === "succeeded") addCaseHypothesisAction(message.bubble, text, message.wrap.dataset.requestId);
	scrollToLatest({ comparisonMessage: card ? message.wrap : undefined });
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
		else
			addMessage(request.messageText, "user-message", {
				requestId: request.requestId,
				attachments: request.attachments,
				capability: request.capability,
			});
	}
	let assistant = findRequestMessage(request.requestId, "ai-message");
	if (!assistant) assistant = addMessage("", "ai-message", { requestId: request.requestId }).wrap;
	request.assistant = messageHandle(assistant);
	if (request.streamedText || request.completedText)
		updateAssistant(request.assistant, request.streamedText || request.completedText);
	else showThinking(request, request.phase);
}

function renderHistory(messages) {
	clearChat();
	if (!Array.isArray(messages) || !messages.length) {
		renderCapabilitySelection();
		renderComposerUsage();
		addWelcome();
		return;
	}
	// 历史只恢复最后一轮的反馈，已发送的工序和比对选项不覆盖当前草稿。
	const latest = messages.at(-1);
	renderCapabilitySelection();
	const latestUsage = latest?.role === "assistant" ? latest : null;
	for (const message of messages) {
		const role = String(message.role || "").toLowerCase();
		const className = role === "user" ? "user-message" : "ai-message";
		const content = messageContent(message);
		const standardComparison =
			role === "assistant" ? window.PcbStandardComparison?.normalize(message.standardComparison) : null;
		const displayContent = content || (!standardComparison && message.status ? `请求状态：${message.status}` : "");
		if (!displayContent && !standardComparison) continue;
		addMessage(displayContent, className, {
			entryId: message.entryId,
			requestId: message.requestId,
			citationValidation: message.citationValidation,
			sources: message.sources,
			capability: message.capability,
			process: message.process,
			attachments: message.attachments,
			standardComparison,
			// 请求状态只属于助手回答；挂到用户消息上会留下永久的“未完成: running”标签。
			status: role === "assistant" ? message.status : undefined,
		});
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
	const latestMessage = chatBox.lastElementChild;
	scrollToLatest({
		restoreFollow: true,
		comparisonMessage: latestMessage?.querySelector(".standard-comparison") ? latestMessage : undefined,
	});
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
		result.errorCode === "CHAT_FILE_TOO_LONG"
			? "附件文字超过 5 万字，请拆分后重试。"
			: result.errorCode === "CHAT_FILE_UNREADABLE"
				? "未能读取附件，请检查文件是否损坏，或换用可复制文字的文件。"
				: result.errorCode === "MODEL_CONNECTION_ERROR"
					? "模型服务连接失败，请检查本机网络或代理设置后重试。"
					: status === "cancelled" || status === "canceled"
						? request.streamedText || request.completedText || "已停止生成。"
						: "未能生成回答，请重试。";
	const standardComparison =
		status === "succeeded" ? window.PcbStandardComparison?.normalize(result.standardComparison) : null;
	updateAssistant(request.assistant, reply || (standardComparison ? "" : fallback), {
		citationValidation: result.citationValidation,
		sources: result.sources,
		status,
		capability: result.capability || (status === "succeeded" ? request.capability : undefined),
		standardComparison,
	});
	request.usageSnapshot = result.usage || request.usageSnapshot;
	request.model = result.model || request.model;
	request.elapsedMs = result.elapsedMs;
	stopUsageClock(request);
	renderRequestUsage(request, "complete");
	setRunStatus("");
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
	const result = terminalResult(final) || asObject(final);
	if (request.files?.length && (result.errorCode?.startsWith("CHAT_FILE_") || request.uploadRejected)) {
		state.files.set(request.sessionId, request.files);
		state.capabilities.set(request.sessionId, request.capability);
		storeComposerDraft(`pcb.chatDraft.${request.sessionId}`, request.originalText);
		if (isVisibleRequest(request)) {
			userInput.value = request.originalText;
			renderCapabilitySelection();
			resizeUserInput();
		}
	}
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
		request.usageSnapshot = stateResponse.usage || request.usageSnapshot;
		request.model = stateResponse.model || request.model;
		if (Number.isFinite(stateResponse.elapsedMs)) request.startedAt = Date.now() - stateResponse.elapsedMs;
		showThinking(request, stateResponse.knowledge?.status === "searching" ? "正在查找资料" : "正在思考");
		if (isVisibleRequest(request)) {
			renderRequestUsage(request);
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
	if (payload.toolName === "search_case_records") {
		if (type === "tool_started") return "正在查询案件记录";
		if (payload.isError) return "案件记录查询失败";
		if (payload.status === "no_match") return "未找到符合条件的案件记录";
		if (payload.status === "unavailable") return "当前条件下无可查询的案件记录";
		return "案件记录查询完成";
	}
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
	const originalText = userInput.value.trim();
	const files = state.files.get(capabilityKey()) || [];
	const text = originalText || (files.length ? "请分析附件内容。" : "");
	if (
		!text ||
		(state.sessionId && state.runs.has(state.sessionId)) ||
		state.loadingSession ||
		state.creatingSession ||
		(state.deletingSessionId && state.deletingSessionId === state.sessionId)
	)
		return;
	let sessionId = state.sessionId;
	const previousDraftKey = draftKey();
	if (fileError) fileError.textContent = "";
	if (state.caseId && !state.caseRecord) {
		setRunStatus("案件无法打开。请返回工作台核对案件。", true);
		return;
	}
	if (!sessionId) {
		try {
			await createSession(state.caseId);
			sessionId = state.sessionId;
			if (!sessionId) throw new Error("Session creation returned no session ID");
		} catch (error) {
			setConnection(false, error.message);
			setRunStatus(error.message || "Unable to create a session", true);
			return;
		}
	}

	const requestId = makeRequestId();
	const capability = currentCapability(sessionId);

	const request = {
		sessionId,

		requestId,
		messageText: text,
		capability,
		files,
		originalText,
		attachments: files.map((file) => file.name),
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
	// 选项只作用于本轮，保留在请求和历史消息中。
	state.files.delete("new");
	state.files.delete(sessionId);
	state.capabilities.delete(sessionId);
	renderCapabilitySelection();
	state.runs.set(sessionId, request);
	// 只有目标会话仍是当前视图时才写 DOM；否则请求静默在后台执行。
	if (state.sessionId === sessionId) {
		setActiveRequest(request);
		addMessage(text, "user-message", { requestId, capability, attachments: request.attachments });
		request.assistant = addMessage("", "ai-message", { requestId });
		startUsageClock(request);
		showThinking(request, files.length ? "正在上传附件" : "正在思考");
	}
	userInput.value = "";
	storeComposerDraft(previousDraftKey, "");
	storeComposerDraft();
	resizeUserInput();
	try {
		const attachments = files.length ? await Promise.all(files.map(encodeAttachment)) : undefined;
		if (!currentRequest(request)) return;
		const result = await api.sendMessage(sessionId, {
			requestId,
			message: text,
			capability,
			attachments,
			signal: request.controller.signal,
			onEvent: (event) => {
				if (!currentRequest(request)) return;
				// 侧栏标题和知识库状态属于页面级信息，后台请求也要更新标题。
				if (["request_started", "message_delta", "message_completed", "request_finished"].includes(event?.type))
					refreshSessionTitleAfterAcceptedRequest(request);
				const visible = isVisibleRequest(request);
				if (event.type === "attachments_reading") showThinking(request, "正在读取附件");
				else if (
					event.type === "attachments_ready" ||
					event.type === "tool_completed" ||
					event.type === "request_started"
				)
					showThinking(request);
				else if (event.type === "knowledge_snapshot")
					showThinking(request, event.payload?.status === "searching" ? "正在查找资料" : "正在思考");
				else if (event.type === "tool_started") showThinking(request, eventStatus(event));
				const status = eventStatus(event);
				if (status && visible && ["retrying", "context_compacting"].includes(event.type))
					showThinking(request, status);
				if (event?.type === "message_delta") {
					const delta = typeof asObject(event.payload).delta === "string" ? event.payload.delta : "";
					if (!delta) return;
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
			request.uploadRejected = true;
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
	showThinking(request, "正在停止");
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
	state.files.delete("new");
	state.capabilities.delete("new");
	void loadCaseContext(null);
	restoreComposerDraft();
	safeStorageRemove(SELECTED_SESSION_KEY);
	sessionTitle.textContent = NEW_SESSION_TITLE;
	setRunStatus("");
	clearChat();
	renderComposerUsage();
	renderCapabilitySelection();
	addWelcome();
	renderSessionList();
}

async function refreshSessions({ preserveSelection = false, requestedCaseId } = {}) {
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
		const candidates = requestedCaseId
			? state.sessions.filter((session) => session.caseId === requestedCaseId)
			: state.sessions;
		const selected = candidates.find((session) => session.sessionId === stored) || candidates[0];
		if (selected) await selectSession(selected.sessionId);
		else {
			showEmptySession();
			await loadCaseContext(requestedCaseId);
			restoreComposerDraft();
			if (requestedCaseId) {
				workspace.hideWelcome();
				addWelcome();
			}
		}
		return true;
	} catch (error) {
		if (generation !== state.sessionListGeneration) return false;
		setConnection(false, sessionLoadError(error));
		setRunStatus(sessionLoadError(error), true);
		return false;
	} finally {
		if (generation === state.sessionListGeneration && !state.creatingSession) state.loadingSession = false;
	}
}

async function createSession(caseId) {
	if (state.creatingSession) return;
	state.creatingSession = true;
	state.loadingSession = true;
	try {
		state.viewGeneration += 1;
		// 新建会话只切换视图，其他会话仍在后台生成。
		detachActiveRequest();
		closeEvidencePreview();
		const created = await api.createSession(caseId);
		if (!created.sessionId) throw new Error("服务未返回会话 ID");
		state.sessionId = created.sessionId;
		movePendingCapability(state.sessionId);
		if (!caseId || state.caseId !== caseId) await loadCaseContext(caseId);
		restoreComposerDraft();
		if (!caseId) clearLaunchCaseUrl();
		safeStorageSet(SELECTED_SESSION_KEY, state.sessionId);
		sessionTitle.textContent = sessionDisplayTitle(created);
		setRunStatus("");
		clearChat();
		renderComposerUsage();
		renderCapabilitySelection();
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
	renderCapabilitySelection();
	restoreComposerDraft();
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
		await loadCaseContext(session.caseId, generation);
		if (!isCurrentView()) return;
		if (launchCaseId !== session.caseId) clearLaunchCaseUrl();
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
		setConnection(false, sessionLoadError(error));
		setRunStatus(sessionLoadError(error), true);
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
		state.files.delete(sessionId);
		state.capabilities.delete(sessionId);
		storeComposerDraft(`pcb.chatDraft.${sessionId}`, "");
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
	workspace.setCollapsed(true);
	// 新对话从空白选项开始，旧会话的草稿仍可继续编辑。
	state.capabilities.delete("new");
	renderCapabilitySelection();
	void createSession().catch((error) => {
		setConnection(false, error.message);
		setRunStatus(error.message || "创建会话失败", true);
	});
});
refreshSessionsBtn.addEventListener("click", () => {
	void refreshSessions({ requestedCaseId: new URLSearchParams(location.search).get("caseId") });
});
sendBtn.addEventListener("click", () => void sendMessage());
stopBtn.addEventListener("click", () => void stopMessage());

capabilitySelector?.addEventListener("click", () => chooseMode(!currentCapability()));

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
	const copyButton = event.target?.closest?.("[data-copy-standard-comparison]");
	if (copyButton && chatBox.contains(copyButton)) void copyStandardComparison(copyButton);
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
	storeComposerDraft();
	resizeUserInput();
});

window.addEventListener("pageshow", (event) => {
	if (!event.persisted) return;
	// 浏览器后退可能从缓存恢复旧页面，此时会话状态仍由服务端对账。
	if (state.sessionId) void selectSession(state.sessionId);
	else restoreComposerDraft();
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
// 兼容旧的比对链接，在会话恢复后应用指定能力。
const initialReview = launchParams.get("mode") === "review";
import("/cases/graph.js")
	.then(({ mountChatActions, mountAssistantTools }) => {
		mountChatActions(document.getElementById("chat-actions"), () => newSessionBtn.click());
		// 新组件就绪后再替换原生入口，脚本加载失败时仍可正常提问。
		if (!mountAssistantTools) return;
		const update = mountAssistantTools({
			onAttach: selectFiles,
			onCompare: () => chooseMode(!currentCapability()),
		});
		renderTools = () =>
			update({
				session: state.sessionId,
				compare: Boolean(currentCapability()),
				locked: userInput.disabled,
				usage: usageStatus.dataset.state,

				fields: Object.fromEntries(Object.entries(usageFields).map(([key, value]) => [key, value.textContent])),
			});
		renderTools();
	})
	.catch(() => {
		// 组件加载失败时仍可从会话抽屉创建对话。
		document.getElementById("chat-actions").replaceChildren(newSessionBtn);
	});
let initialMode = initialReview;
let restoringSession = true;
function chooseMode(review) {
	if (restoringSession) initialMode = review;
	if (!workspace.collapsed) workspace.setCollapsed(true);
	setCapabilityForCurrent(review ? STANDARD_COMPARISON_CAPABILITY : null);
	userInput.focus();
}
for (const link of document.querySelectorAll("[data-pcb-module=chat]")) {
	link.addEventListener("click", (event) => {
		if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		const url = new URL(location.href);
		url.searchParams.delete("mode");
		if (url.href !== location.href) history.pushState(null, "", url);
		chooseMode(false);
	});
}
window.addEventListener("popstate", () => chooseMode(new URLSearchParams(location.search).get("mode") === "review"));
void refreshSessions({ requestedCaseId: launchCaseId }).then(() => {
	restoringSession = false;
	setCapabilityForCurrent(initialMode ? STANDARD_COMPARISON_CAPABILITY : null);
});
