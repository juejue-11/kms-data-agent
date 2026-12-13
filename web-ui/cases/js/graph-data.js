// 根因关联图只读取案件接口返回的数据，节点来源保留到证据记录。

const SAGEM_NUMBER = "CS20260702001";
const GUANGXIANG_NUMBER = "CS2026072701";

const STAGE_LABELS = {
	D1: "D1 信息",
	D2: "D2 缺陷",
	D3: "D3 围堵",
	D4: "D4 根因",
	D5: "D5 改善",
	D6: "D6 验证",
	D7: "D7 预防",
	D8: "D8 结案",
};

// 两份真实 8D 报告的节点短语来自 seed-cases.ts 中的已确认证据。
const KNOWN_CHAIN = {
	sagem: {
		page: 4,
		photoName: "image8.png",
		occurrence: [
			["主轴吸尘管破损", "ev-seed-sagem-hose", ["吸尘管破损"]],
			["吸尘不足", "ev-seed-sagem-hose", ["吸尘管破损"]],
			["精修刀断刀", "ev-seed-sagem-alarm", ["断刀记录"]],
			["漏精修", "ev-seed-sagem-root", ["发生原因、流出原因"]],
		],
		escape: [
			["断刀后送错 set", "ev-seed-sagem-set", ["set 错位", "风险数量"]],
			["未按整 PNL 送检", "ev-seed-sagem-escape", ["只要求送检异常 set"]],
			["ERP 未锁批", "ev-seed-sagem-erp", ["ERP 防呆"]],
		],
	},
	guangxiang: {
		// 光祥报告第 4 页的第一张图片是 image11，接口返回的首项即该图片。
		page: 4,
		photoName: "image11.png",
		occurrence: [
			["曝光能量偏低", "ev-seed-guangxiang-root", ["曝光能量偏低"]],
			["油墨固化不完全", "ev-seed-guangxiang-root", ["曝光能量偏低"]],
			["油墨偏脆掉屑", "ev-seed-guangxiang-root", ["曝光能量偏低"]],
			["油墨擦花", "ev-seed-guangxiang-defect", ["焊盘边缘掉油"]],
		],
		escape: [
			["焊盘边缘掉油", "ev-seed-guangxiang-escape", ["缺陷目视检出不足"]],
			["目视难以识别", "ev-seed-guangxiang-escape", ["缺陷目视检出不足"]],
			["检验员判定放行", "ev-seed-guangxiang-escape", ["缺陷目视检出不足"]],
		],
	},
};

function text(value) {
	if (value === null || value === undefined) return "";
	return String(value).trim();
}

function compact(value, max = 260) {
	const result = text(value).replace(/\s+/g, " ");
	return result.length > max ? `${result.slice(0, max - 1)}…` : result;
}

function knownCase(record) {
	const number = text(record?.number);
	// 只按案件号识别真实案例，避免客户名称相同导致错误套用根因链。
	if (number === SAGEM_NUMBER) return KNOWN_CHAIN.sagem;
	if (number === GUANGXIANG_NUMBER) return KNOWN_CHAIN.guangxiang;
	return null;
}

function evidenceList(record) {
	return Array.isArray(record?.evidence) ? record.evidence : [];
}

function findEvidence(record, expectedId, titleHints = []) {
	const evidence = evidenceList(record);
	const exact = evidence.find((item) => text(item.id) === expectedId);
	if (exact) return exact;
	return evidence.find((item) => titleHints.length && titleHints.every((hint) => text(item.title).includes(hint)));
}

function evidenceDetail(evidence, fallback, status = "confirmed") {
	const stateLabel =
		{
			pending: "待确认",
			supported: "已有支持",
			confirmed: "已确认",
			rejected: "已驳回",
		}[status] || "待确认";
	const detail = compact(evidence?.excerpt || fallback);
	return detail ? `${stateLabel} · ${detail}` : stateLabel;
}

function knownNodes(record, definitions) {
	return definitions.flatMap(([label, expectedId, titleHints]) => {
		const evidence = findEvidence(record, expectedId, titleHints);
		if (!evidence) return [];
		return [
			{
				label,
				detail: evidenceDetail(evidence, evidence.title, text(evidence.status)),
				evidenceId: text(evidence.id),
			},
		];
	});
}

function hypothesisEvidence(record, hypothesis) {
	const ids = [
		...(Array.isArray(hypothesis?.supportIds) ? hypothesis.supportIds : []),
		...(Array.isArray(hypothesis?.counterIds) ? hypothesis.counterIds : []),
		...(Array.isArray(hypothesis?.sourceEvidenceIds) ? hypothesis.sourceEvidenceIds : []),
	];
	const evidence = evidenceList(record);
	return ids.map((id) => evidence.find((item) => text(item.id) === text(id))).find(Boolean);
}

function genericNodes(record, category) {
	const hypotheses = Array.isArray(record?.hypotheses)
		? record.hypotheses.filter((item) => text(item.category) === category && text(item.title))
		: [];
	const result = hypotheses.map((hypothesis) => {
		const evidence = hypothesisEvidence(record, hypothesis);
		return {
			label:
				hypothesis.status === "confirmed"
					? text(hypothesis.title)
					: `${hypothesis.status === "rejected" ? "已排除" : "待验证"} · ${text(hypothesis.title)}`,
			detail: evidenceDetail(evidence, hypothesis.rationale || hypothesis.check, text(hypothesis.status)),
			evidenceId: text(evidence?.id),
		};
	});
	if (result.length) return result;

	const noteKey = category === "occurrence" ? "occurrenceCause" : "escapeCause";
	const note = text(record?.stageNotes?.[noteKey]);
	if (!note) return [];
	const evidence = evidenceList(record).find((item) =>
		text(item.title).includes(category === "occurrence" ? "发生原因" : "流出原因"),
	);
	return [
		{
			label: category === "occurrence" ? "发生原因记录" : "流出原因记录",
			detail: evidenceDetail(evidence, note, "pending"),
			evidenceId: text(evidence?.id),
		},
	];
}

function statusOf(record) {
	const source = [text(record?.stageNotes?.d6), text(record?.closure?.note)].join(" ");
	if (/待跟进客户端效果|客户端效果待跟进/.test(source)) return "待跟进客户端效果";
	if (source.includes("持续跟进中")) return "持续跟进中";
	if (record?.closure?.validation === true) return "已验证";
	if (record?.closure?.status === "closed") return "已结案";
	return STAGE_LABELS[text(record?.stage)] || "";
}

function quantityOf(record) {
	const quantity = text(record?.quantity);
	const total = text(record?.quantityTotal);
	if (quantity && total) return `${quantity} / ${total}`;
	if (quantity) return `${quantity} pcs`;
	return "";
}

function attachmentOf(record) {
	const attachments = Array.isArray(record?.attachments) ? record.attachments : [];
	return (
		attachments.find((item) => /(?:pptx?|presentation|powerpoint)/i.test(`${text(item.name)} ${text(item.type)}`)) ||
		attachments[0]
	);
}

function attachmentIdOf(record) {
	const attachment = attachmentOf(record);
	const report = evidenceList(record).find((item) => item.id?.startsWith("ev-seed-") && item.attachmentId);
	return text(report?.attachmentId || attachment?.id);
}

function sourceUrl(record) {
	const attachmentId = attachmentIdOf(record);
	if (!text(record?.id) || !attachmentId) return "";
	return `/api/cases/${encodeURIComponent(text(record.id))}/attachments/${encodeURIComponent(attachmentId)}`;
}

async function photoUrl(record, known, api) {
	const attachmentId = attachmentIdOf(record);
	if (!known || !attachmentId) return "";
	const page = known.page;
	try {
		const media = `${sourceUrl(record)}/page-media`;
		const response = await api(`${media}?page=${page}`);
		if (!response.images?.includes(known.photoName)) return "";
		return `${media}/${known.photoName}?page=${page}`;
	} catch {
		// 图片失败时仍保留案件与证据节点，避免媒体接口影响关系图加载。
		return "";
	}
}

function graphRecord(record, occurrence, escapeNodes, photo) {
	return {
		id: text(record?.id),
		customer: text(record?.customer),
		title: text(record?.title),
		batch: text(record?.batch),
		status: statusOf(record),
		quantity: quantityOf(record),
		spec: text(record?.spec),
		actual: text(record?.measured),
		photo,
		source: sourceUrl(record),
		occurrence,
		escape: escapeNodes,
	};
}

// 保持案件顺序，媒体只为当前案件加载。
export async function graphCases(records, selectedId, api) {
	const source = Array.isArray(records) ? records.filter(Boolean) : [];
	// 两份原报告固定在前，其他案件沿用列表顺序。
	const rank = (item) => [SAGEM_NUMBER, GUANGXIANG_NUMBER].indexOf(item.number) + 1 || 3;
	source.sort((a, b) => rank(a) - rank(b));
	const selected = source.find((record) => text(record?.id) === text(selectedId)) || source[0];
	return Promise.all(
		source.map(async (record) => {
			const known = knownCase(record);
			const occurrence = known ? knownNodes(record, known.occurrence) : genericNodes(record, "occurrence");
			const escapeNodes = known ? knownNodes(record, known.escape) : genericNodes(record, "escape");
			const photo = record === selected ? await photoUrl(record, known, api) : "";
			return graphRecord(record, occurrence, escapeNodes, photo);
		}),
	);
}
