const REPORT_TYPES = new Set(["initial", "analysis", "8d"]);

const REPORT_TYPE_TITLES = Object.freeze({
	initial: "客诉初步回复",
	analysis: "质量分析报告",
	"8d": "8D 质量改善报告",
});

const ACTION_STATUS_LABELS = Object.freeze({
	todo: "待开始",
	doing: "进行中",
	verify: "待验证",
	done: "已完成",
});

const HYPOTHESIS_STATUS_LABELS = Object.freeze({
	pending: "待确认",
	supported: "已有支持证据，待确认",
	confirmed: "已确认",
	rejected: "已排除",
});

// 初步回复只能使用客户可见事实，内部调查词汇在这里集中拦截，避免把根因和措施提前带给客户。
const INTERNAL_INVESTIGATION_TERMS = [
	"发生原因",
	"流出原因",
	"根因",
	"5Why",
	"吸尘管",
	"精修刀",
	"ERP",
	"曝光能量",
	"FQC",
	"PQA",
	"D4",
	"D5",
	"D6",
	"D7",
];

function hasText(value) {
	return typeof value === "string" && value.trim().length > 0;
}

function valueOr(value, fallback = "待补充") {
	return hasText(value) ? value.trim() : fallback;
}

function listFrom(record, key) {
	return Array.isArray(record?.[key]) ? record[key] : [];
}

function notesFrom(record) {
	return record && typeof record.stageNotes === "object" && record.stageNotes !== null ? record.stageNotes : {};
}

function confirmedEvidence(record) {
	return listFrom(record, "evidence").filter((item) => item?.status === "confirmed");
}

function sourceFromEvidence(item) {
	return {
		id: String(item.id),
		title: valueOr(item.title, "未命名来源"),
		source: valueOr(item.source, "来源文件未记录"),
		location: valueOr(item.location, "来源位置未记录"),
	};
}

function uniqueSources(items) {
	const seen = new Set();
	const sources = [];
	for (const item of items) {
		if (!hasText(item?.id) || seen.has(item.id)) continue;
		seen.add(item.id);
		sources.push(sourceFromEvidence(item));
	}
	return sources;
}

function caseTitle(record) {
	return valueOr(record?.title, "客诉案件");
}

function titleFor(record, type) {
	return `${caseTitle(record)} · ${REPORT_TYPE_TITLES[type]}`;
}

function quantityText(record) {
	const quantity = Number.isFinite(record?.quantity) ? String(record.quantity) : "";
	const total = Number.isFinite(record?.quantityTotal) ? String(record.quantityTotal) : "";
	if (quantity && total)
		return `${quantity}/${total} pcs${hasText(record.defectRate) ? `（${record.defectRate.trim()}）` : ""}`;
	if (quantity) return `${quantity} pcs`;
	if (hasText(record?.defectRate)) return record.defectRate.trim();
	return "待补充";
}

// 客户和料号已列在页眉，正文只补充描述里缺少的事实。
function problemFacts(record, includeNumber) {
	const description = valueOr(record?.description, "问题描述待补充");
	const lines = [!includeNumber && record.customer ? `${record.customer}反馈：${description}` : description];
	const extra = [];
	for (const [label, value] of [
		["客户料号", record.customerPart],
		["规格", record.spec],
		["实测", record.measured],
		["不良数量", quantityText(record)],
	]) {
		if (hasText(value) && value !== "待补充" && !description.replaceAll(" ", "").includes(value.replaceAll(" ", "")))
			extra.push(`${label} ${value}`);
	}
	if (extra.length) lines.push(`${extra.join("，")}。`);
	return lines.join("\n");
}

function hasContainment(record) {
	const notes = notesFrom(record);
	return (
		hasText(notes.containment) ||
		confirmedEvidence(record).some(
			(item) => item.kind === "围堵记录" || /围堵/.test(`${item.title || ""}${item.kind || ""}`),
		)
	);
}

function containmentText(record) {
	const notes = notesFrom(record);
	const lines = [];
	if (hasText(notes.containment)) lines.push(`来源记录：${notes.containment.trim()}`);
	if (hasText(notes.riskScope)) lines.push(`风险范围：${notes.riskScope.trim()}`);
	if (lines.length) return lines.join("\n");

	const evidence = confirmedEvidence(record).find((item) => item.kind === "围堵记录");
	if (hasText(evidence?.excerpt)) return `来源记录：${evidence.excerpt.trim()}`;
	return "临时围堵状态待补充。";
}

function initialContainmentText(record) {
	return hasContainment(record)
		? containmentText(record)
				.replace(/^来源记录：/, "")
				.split("\n")[0]
		: "临时围堵安排待确认。";
}

function hypothesisText(item) {
	const status = item?.status || "pending";
	const statusLabel = HYPOTHESIS_STATUS_LABELS[status] || "状态待确认";
	const sourceLabel =
		hasText(item?.confirmationSource) && status === "confirmed"
			? `来源结论（${item.confirmationSource.trim()}）`
			: statusLabel;
	const lines = [`${sourceLabel}：${valueOr(item?.title)}`];
	if (hasText(item?.rationale)) lines.push(`依据：${item.rationale.trim()}`);
	if (hasText(item?.check) && status !== "confirmed") lines.push(`核查：${item.check.trim()}`);
	return lines.join("\n");
}

function rootCauseText(record) {
	const notes = notesFrom(record);
	const lines = [];
	const occurrenceConclusion = stripReportPrefix(notes.occurrenceCause);
	const escapeConclusion = stripReportPrefix(notes.escapeCause);
	if (occurrenceConclusion) lines.push(`发生原因（来源报告结论）：${occurrenceConclusion}`);
	if (escapeConclusion) lines.push(`流出原因（来源报告结论）：${escapeConclusion}`);
	if (!occurrenceConclusion && hasText(notes.fiveWhyOccurrence)) {
		lines.push(`发生 5Why（来源报告记录）：${notes.fiveWhyOccurrence.trim()}`);
	}
	if (!escapeConclusion && hasText(notes.fiveWhyEscape)) {
		lines.push(`流出 5Why（来源报告记录）：${notes.fiveWhyEscape.trim()}`);
	}

	const hypotheses = listFrom(record, "hypotheses");
	for (const item of hypotheses) {
		const coveredByConclusion =
			item?.status === "confirmed" &&
			((item.category === "occurrence" && occurrenceConclusion) || (item.category === "escape" && escapeConclusion));
		if (!coveredByConclusion) lines.push(hypothesisText(item));
	}
	if (!lines.length && hasText(notes.d4)) lines.push(`调查记录：${notes.d4.trim()}`);
	return lines.length ? lines.join("\n\n") : "根因调查结论待确认。";
}

function stripReportPrefix(value) {
	if (!hasText(value)) return "";
	return value.trim().replace(/^(?:报告结论|来源记录)[：:]\s*/, "");
}

function actionText(record) {
	const actions = listFrom(record, "actions");
	if (!actions.length) return "改善措施待补充。";

	return actions
		.map((item) => {
			const details = [
				`${valueOr(item.title, "未命名措施")}（${ACTION_STATUS_LABELS[item.status] || "状态待确认"}）`,
			];
			if (hasText(item.owner)) details.push(`责任人：${item.owner.trim()}`);
			if (hasText(item.due)) details.push(`截止：${item.due.trim()}`);
			if (hasText(item.acceptance)) details.push(`验收依据：${item.acceptance.trim()}`);
			return details.join("；");
		})
		.join("\n");
}

function pendingActions(record) {
	return listFrom(record, "actions").filter((item) => item?.status && item.status !== "done");
}

function unresolvedText(value) {
	if (!hasText(value)) return false;
	return (
		/未完成|未修订|未提供|待跟进|持续跟进|待验证|待确认|无记录|空白/.test(value) ||
		/(?:^|[：:]\s*)\/(?:\s|$)/.test(value)
	);
}

function unresolvedVerification(record) {
	const notes = notesFrom(record);
	const closure = record?.closure || {};
	return closure.validation !== true || unresolvedText(notes.d6) || pendingActions(record).length > 0;
}

function unresolvedPrevention(record) {
	const notes = notesFrom(record);
	const closure = record?.closure || {};
	return closure.prevention !== true || unresolvedText(notes.d7);
}

function closureGaps(record) {
	const closure = record?.closure || {};
	const gaps = [];
	if (unresolvedVerification(record)) gaps.push("效果验证");
	if (unresolvedPrevention(record)) gaps.push("预防再发");
	if (closure.reportIssued !== true) gaps.push("报告签发");
	if (closure.status !== "closed") gaps.push("结案确认");
	return gaps;
}

function actuallyClosed(record) {
	return record?.closure?.status === "closed" && closureGaps(record).length === 0;
}

function unresolvedProductionDate(record) {
	return (
		record?.productionDateStatus === "needs-review" ||
		/待核对|疑似|不确定/.test(valueOr(notesFrom(record).productionDate, ""))
	);
}

function analysisSignals(record) {
	const stageNumber = Number(String(record?.stage || "").replace(/^D/, ""));
	if (Number.isFinite(stageNumber) && stageNumber >= 4) return true;
	if (listFrom(record, "hypotheses").some((item) => item?.status === "confirmed" || item?.status === "supported"))
		return true;
	const notes = notesFrom(record);
	if ([notes.d4, notes.occurrenceCause, notes.escapeCause, notes.fiveWhyOccurrence, notes.fiveWhyEscape].some(hasText))
		return true;
	return confirmedEvidence(record).some((item) =>
		/根因|设备记录|流程记录|流出原因|改善记录/.test(`${item.kind || ""}${item.title || ""}`),
	);
}

function reportSources(record, type) {
	const evidence = confirmedEvidence(record);
	if (type === "initial") {
		return uniqueSources(evidence.filter((item) => item.kind === "原始客诉报告" || item.kind === "围堵记录"));
	}
	return uniqueSources(evidence);
}

function verifyType(type) {
	if (!REPORT_TYPES.has(type)) throw new TypeError(`不支持的报告类型：${String(type)}`);
}

function analysisSections(record) {
	return [
		{ title: "问题概况", text: problemFacts(record, true) },
		{ title: "临时围堵", text: containmentText(record) },
		{ title: "调查与根因", text: rootCauseText(record) },
		{ title: "改善措施", text: actionText(record) },
		{ title: "验证与风险", text: verificationText(record) },
	];
}

function verificationText(record) {
	const notes = notesFrom(record);
	const closure = record?.closure || {};
	const lines = [closure.validation === true ? "效果验证已完成。" : "效果验证未完成。"];
	if (hasText(notes.d6)) lines.push(`来源记录：${notes.d6.trim()}`);
	if (hasText(closure.note)) lines.push(`闭环备注：${closure.note.trim()}`);
	const pending = pendingActions(record);
	if (pending.length) lines.push(`待完成措施：${pending.map((item) => valueOr(item.title, "未命名措施")).join("、")}`);
	return lines.join("\n");
}

function preventionText(record) {
	const notes = notesFrom(record);
	if (hasText(notes.d7)) {
		const prefix = unresolvedText(notes.d7)
			? "预防再发标记已记录，但来源记录仍有未完成项。"
			: record?.closure?.prevention === true
				? "预防再发已完成记录。"
				: "预防再发尚未完成。";
		return `${prefix}\n来源记录：${notes.d7.trim()}`;
	}
	return record?.closure?.prevention === true ? "预防再发已完成记录。" : "预防再发尚未完成。";
}

function closureText(record) {
	const gaps = closureGaps(record);
	if (!gaps.length && actuallyClosed(record)) return "已结案，效果验证、预防再发和报告签发均已确认。";
	return `未结案。待完成：${gaps.length ? gaps.join("、") : "结案确认"}。`;
}

function eightDSections(record) {
	const notes = notesFrom(record);
	return [
		{
			title: "D1 组建团队",
			text: [
				hasText(record?.owner) ? `负责人：${record.owner.trim()}` : "负责人待指定。",
				hasText(notes.team) ? `来源记录：${notes.team.trim()}` : "团队信息待补充。",
			].join("\n"),
		},
		{ title: "D2 问题描述", text: problemFacts(record, true) },
		{ title: "D3 临时围堵", text: containmentText(record) },
		{ title: "D4 根因分析", text: rootCauseText(record) },
		{ title: "D5 纠正措施", text: actionText(record) },
		{ title: "D6 效果验证", text: verificationText(record) },
		{ title: "D7 预防再发", text: preventionText(record) },
		{ title: "D8 结案", text: closureText(record) },
	];
}

function initialSections(record) {
	return [
		{ title: "问题概况", text: problemFacts(record, false) },
		{
			title: "影响范围",
			text:
				[
					record.batch && `批次 ${record.batch}`,
					Number.isFinite(record.quantity) && `已反馈不良 ${quantityText(record)}`,
				]
					.filter(Boolean)
					.join("，") || "影响范围待确认。",
		},
		{ title: "临时处置", text: initialContainmentText(record) },
		{
			title: "后续安排",
			text: valueOr(
				record.stageNotes?.nextStep,
				record.closure?.validation
					? "改善效果已验证，请核对后续跟进安排。"
					: "后续需确认改善效果，反馈时间待确定。",
			),
		},
	];
}

function sectionText(draft) {
	return listFrom(draft, "sections")
		.map((section) => `${section?.title || ""}\n${section?.text || ""}`)
		.join("\n");
}

function addWarning(warnings, warning) {
	if (!warnings.includes(warning)) warnings.push(warning);
}

function hasInternalLeak(draft) {
	const text = sectionText(draft);
	return INTERNAL_INVESTIGATION_TERMS.some((term) => text.includes(term));
}

function expectedSectionCount(type) {
	return type === "initial" ? 4 : type === "analysis" ? 5 : 8;
}

export function recommendedType(record) {
	if (actuallyClosed(record)) return "8d";
	return analysisSignals(record) ? "analysis" : "initial";
}

export function buildDraft(record, type) {
	verifyType(type);
	const sections =
		type === "initial"
			? initialSections(record)
			: type === "analysis"
				? analysisSections(record)
				: eightDSections(record);
	return {
		reportType: type,
		title: titleFor(record, type),
		sections,
		sources: reportSources(record, type),
	};
}

export function draftWarnings(record, draft) {
	const warnings = [];
	if (draft?.sections?.some((section) => !section.text?.trim())) warnings.push("部分章节正文为空，请补充后再发送。");
	const type = draft?.reportType;
	if (!REPORT_TYPES.has(type)) return ["报告类型无效，无法检查草稿。"];

	if (listFrom(draft, "sections").length !== expectedSectionCount(type)) {
		addWarning(warnings, `${REPORT_TYPE_TITLES[type]}章节数量不完整。`);
	}
	if (!listFrom(draft, "sources").length) addWarning(warnings, "报告暂无可引用的已确认来源。");

	if (type === "initial") {
		if (!hasText(record?.customer)) addWarning(warnings, "初步回复缺少客户名称。");
		if (!hasText(record?.description)) addWarning(warnings, "初步回复缺少问题描述。");
		if (hasInternalLeak(draft)) addWarning(warnings, "初步回复包含内部调查信息，请移除根因、措施和内部流程细节。");
		return warnings;
	}

	if (!hasText(record?.customer)) addWarning(warnings, "案件缺少客户名称。");
	if (!hasText(record?.part) && !hasText(record?.customerPart))
		addWarning(warnings, "案件缺少料号或客户料号 / 机型。");
	if (!hasText(record?.description)) addWarning(warnings, "问题描述尚未完整记录。");
	if (!hasText(record?.spec) || !hasText(record?.measured)) addWarning(warnings, "规格或实测值未提供。");

	const hypotheses = listFrom(record, "hypotheses");
	if (!analysisSignals(record)) addWarning(warnings, "调查结论暂无已确认依据。");
	const unresolvedHypotheses = hypotheses.filter(
		(item) => item?.status && item.status !== "confirmed" && item.status !== "rejected",
	);
	if (unresolvedHypotheses.length) {
		addWarning(
			warnings,
			`存在待确认的调查判断：${unresolvedHypotheses.map((item) => valueOr(item.title, "未命名判断")).join("、")}。`,
		);
	}

	const actions = listFrom(record, "actions");
	if (!actions.length) addWarning(warnings, "改善措施尚未记录。");
	if (actions.some((item) => !hasText(item?.owner))) addWarning(warnings, "部分改善措施未记录责任人。");
	if (pendingActions(record).length) addWarning(warnings, "仍有改善措施处于进行中或待验证。");
	if (unresolvedProductionDate(record)) addWarning(warnings, "生产日期或日期口径待核对。");
	if (unresolvedVerification(record)) addWarning(warnings, "效果验证尚未完成，不能作为已验证结论。");
	if (unresolvedPrevention(record)) addWarning(warnings, "预防再发仍有未完成项，不能作为已固化结论。");

	if (type === "8d") {
		const gaps = closureGaps(record);
		if (gaps.length) addWarning(warnings, `完整 8D 尚未满足结案条件：${gaps.join("、")}。`);
	}
	return warnings;
}
