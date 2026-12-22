import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isClosed, stageName } from "../../web-ui/cases/js/workflow.js";
import { AppError, type Source } from "../contracts/protocol.ts";
import { atomicJson } from "../sessions/session-store.ts";
import { extractPptxSlides } from "./pptx-text.ts";
import { buildInitialCase, initialCases, seedAttachmentPath } from "./seed-cases.ts";
import type {
	AttachmentInput,
	CaseAction,
	CaseActivity,
	CaseAttachment,
	CaseAttachmentRecord,
	CaseClosure,
	CaseCreateInput,
	CaseEvidence,
	CaseHypothesis,
	CaseKnowledgeCandidate,
	CasePatchInput,
	CaseReport,
	CaseReportExport,
	CaseReportSection,
	CaseReportSource,
	CaseSeverity,
	CaseStage,
	ComplaintCase,
} from "./types.ts";

// 客诉案件按服务器验证的访客身份隔离保存，附件与案件数据共用同一所有者边界。
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 5000;
const caseIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const severities = new Set<CaseSeverity>(["critical", "major", "minor"]);
const stages = new Set<CaseStage>(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
const hypothesisCategories = new Set(["occurrence", "escape"]);
const hypothesisStatuses = new Set(["pending", "supported", "confirmed", "rejected"]);
const actionStatuses = new Set(["todo", "doing", "verify", "done"]);
const knowledgeStatuses = new Set(["pending", "published", "returned"]);

interface PersistedCase {
	schemaVersion: 1;
	ownerId: string;
	case: ComplaintCase;
}

function text(value: unknown, field: string, required = true, max = 5000): string {
	if (typeof value !== "string") {
		if (!required && value === undefined) return "";
		throw new AppError("INVALID_INPUT", 400, `${field} 必须是文本`);
	}
	const result = value.trim();
	if (required && !result) throw new AppError("INVALID_INPUT", 400, `${field} 不能为空`);
	if (result.length > max) throw new AppError("INVALID_INPUT", 400, `${field} 超过长度限制`);
	return result;
}

function optionalText(value: unknown, field: string, max = 5000): string | undefined {
	if (value === undefined) return undefined;
	return text(value, field, false, max) || undefined;
}

function integer(value: unknown, field: string, defaultValue?: number): number {
	if (value === undefined && defaultValue !== undefined) return defaultValue;
	if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 2147483647)
		throw new AppError("INVALID_INPUT", 400, `${field} 必须是非负整数`);
	return Number(value);
}

function stringArray(value: unknown, field: string): string[] {
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
		throw new AppError("INVALID_INPUT", 400, `${field} 必须是文本数组`);
	return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
}

function dateText(value: unknown, field: string, fallback: string): string {
	if (value === undefined) return fallback;
	const result = text(value, field, false, 80);
	if (result && Number.isNaN(Date.parse(result))) throw new AppError("INVALID_INPUT", 400, `${field} 不是有效时间`);
	return result || fallback;
}

function ensurePlainObject(value: unknown, field: string): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new AppError("INVALID_INPUT", 400, `${field} 格式不正确`);
	return value as Record<string, unknown>;
}

// 按 CSV 引号规则拆分行，避免分隔符位于字段内容时错位。
function splitDelimitedLine(line: string, delimiter: string): string[] {
	const values: string[] = [];
	let value = "";
	let quoted = false;
	for (let index = 0; index < line.length; index++) {
		const character = line[index]!;
		if (character === '"') {
			if (quoted && line[index + 1] === '"') {
				value += '"';
				index++;
			} else quoted = !quoted;
		} else if (character === delimiter && !quoted) {
			values.push(value.trim());
			value = "";
		} else value += character;
	}
	values.push(value.trim());
	return values;
}

function extractCsv(buffer: Buffer): {
	excerpt: string;
	records: CaseAttachmentRecord[];
	fields: Record<string, string>;
} {
	const source = buffer.toString("utf8").replace(/^\uFEFF/, "");
	const lines = source
		.split(/\r?\n/)
		.map((line, index) => ({ line: line.trim(), number: index + 1 }))
		.filter((item) => item.line);
	const delimiter = lines[0]?.line.includes("\t") && !lines[0].line.includes(",") ? "\t" : ",";
	const headers = lines[0] ? splitDelimitedLine(lines[0].line, delimiter) : [];
	const dateIndex = headers.findIndex((header) => /^(timestamp|time|date|日期|时间|业务时间|发生时间)$/i.test(header));
	const records = lines.slice(1, 301).map((item) => {
		const values = splitDelimitedLine(item.line, delimiter);
		const fields = Object.fromEntries(
			headers.flatMap((header, index) => (header && values[index] ? [[header, values[index]!]] : [])),
		);
		return {
			line: item.number,
			text: headers.length
				? headers
						.map((header, index) => (values[index] ? `${header}: ${values[index]}` : ""))
						.filter(Boolean)
						.join(" | ")
						.slice(0, 1000)
				: item.line.slice(0, 1000),
			...(dateIndex >= 0 && values[dateIndex] ? { timestamp: values[dateIndex] } : {}),
			fields,
		};
	});
	const fields: Record<string, string> = {};
	if (lines.length > 1) {
		const values = splitDelimitedLine(lines[1]!.line, delimiter);
		for (const [index, header] of headers.entries()) if (header && values[index]) fields[header] = values[index]!;
	}
	return { excerpt: source.slice(0, MAX_TEXT_CHARS), records, fields };
}

function extractText(
	buffer: Buffer,
	name: string,
	type: string,
): { excerpt: string; records?: CaseAttachmentRecord[]; fields?: Record<string, string> } {
	const lower = `${name} ${type}`.toLowerCase();
	if (lower.includes("csv") || lower.includes("text/csv") || lower.endsWith(".tsv")) return extractCsv(buffer);
	if (
		lower.includes("text/") ||
		lower.endsWith(".log") ||
		lower.endsWith(".txt") ||
		lower.endsWith(".json") ||
		lower.endsWith(".eml")
	) {
		const source = buffer.toString("utf8").replace(/^\uFEFF/, "");
		return {
			excerpt: source.slice(0, MAX_TEXT_CHARS),
			records: source
				.split(/\r?\n/)
				.map((text, index) => ({ line: index + 1, text: text.slice(0, 1000) }))
				.filter((record) => record.text.trim())
				.slice(0, 300),
		};
	}
	// PPTX 报告按页解析真实文本；PDF 与图片仍只保存原件，不伪造内容。
	if (lower.includes("presentation") || lower.endsWith(".pptx")) {
		const slides = extractPptxSlides(buffer);
		if (slides.length) {
			return {
				excerpt: slides
					.map((slide) => `第 ${slide.page} 页：${slide.text}`)
					.join("\n")
					.slice(0, MAX_TEXT_CHARS),
				records: slides.map((slide) => ({
					line: slide.page,
					text: slide.text.slice(0, 1000),
					fields: { page: String(slide.page) },
				})),
			};
		}
		return { excerpt: `已保存 ${name}。未从文件中读取到可解析文本，可打开原件核对。` };
	}
	if (lower.includes("pdf"))
		return { excerpt: `已保存 ${name}。当前运行环境未配置 PDF 文本解析，可从附件下载原文件查看。` };
	return { excerpt: `已保存 ${name}。` };
}

// 保存或升级附件时统一写入真实解析结果；无法解析时保留原件并说明原因。
function applyAttachmentExtraction(attachment: CaseAttachment, bytes: Buffer): CaseAttachment {
	const extracted = extractText(bytes, attachment.name, attachment.type);
	const next: CaseAttachment = {
		...attachment,
		byteLength: bytes.byteLength,
		excerpt: extracted.excerpt,
		parseStatus: extracted.records?.length ? "parsed" : "unsupported",
	};
	if (extracted.records?.length) {
		next.records = extracted.records;
		if (extracted.fields) next.fields = extracted.fields;
		delete next.parseNote;
	} else {
		next.parseNote = "已保存原件，当前未配置此格式的内容解析。";
		delete next.records;
		delete next.fields;
	}
	return next;
}

function validateEvidence(value: unknown, index: number): CaseEvidence {
	const raw = ensurePlainObject(value, `evidence[${index}]`);
	const result: CaseEvidence = {
		id: text(raw.id, `evidence[${index}].id`, true, 100),
		title: text(raw.title, `evidence[${index}].title`, true, 200),
		kind: text(raw.kind, `evidence[${index}].kind`, true, 80),
		source: text(raw.source, `evidence[${index}].source`, true, 500),
		location: text(raw.location, `evidence[${index}].location`, false, 500),
		date: dateText(raw.date, `evidence[${index}].date`, ""),
		excerpt: text(raw.excerpt, `evidence[${index}].excerpt`, false, MAX_TEXT_CHARS),
	};
	const attachmentId = optionalText(raw.attachmentId, `evidence[${index}].attachmentId`, 100);
	if (attachmentId) result.attachmentId = attachmentId;
	return Object.assign(result, raw);
}

function validateHypothesis(value: unknown, index: number): CaseHypothesis {
	const raw = ensurePlainObject(value, `hypotheses[${index}]`);
	const category = text(raw.category, `hypotheses[${index}].category`, true, 30);
	const status = text(raw.status, `hypotheses[${index}].status`, true, 30);
	if (!hypothesisCategories.has(category) || !hypothesisStatuses.has(status))
		throw new AppError("INVALID_INPUT", 400, "假设状态不合法");
	return Object.assign(
		{
			id: text(raw.id, `hypotheses[${index}].id`, true, 100),
			title: text(raw.title, `hypotheses[${index}].title`, true, 300),
			category: category as CaseHypothesis["category"],
			rationale: text(raw.rationale, `hypotheses[${index}].rationale`, false, 3000),
			check: text(raw.check, `hypotheses[${index}].check`, false, 3000),
			status: status as CaseHypothesis["status"],
			supportIds: stringArray(raw.supportIds ?? [], `hypotheses[${index}].supportIds`),
			counterIds: stringArray(raw.counterIds ?? [], `hypotheses[${index}].counterIds`),
		},
		raw,
	);
}

function validateAction(value: unknown, index: number): CaseAction {
	const raw = ensurePlainObject(value, `actions[${index}]`);
	const status = text(raw.status, `actions[${index}].status`, true, 30);
	if (!actionStatuses.has(status)) throw new AppError("INVALID_INPUT", 400, "措施状态不合法");
	return Object.assign(
		{
			id: text(raw.id, `actions[${index}].id`, true, 100),
			title: text(raw.title, `actions[${index}].title`, true, 500),
			owner: text(raw.owner, `actions[${index}].owner`, false, 200),
			due: dateText(raw.due, `actions[${index}].due`, ""),
			status: status as CaseAction["status"],
			acceptance: text(raw.acceptance, `actions[${index}].acceptance`, false, 1000),
		},
		raw,
	);
}

function validateReport(value: unknown, index: number): CaseReport {
	const raw = ensurePlainObject(value, `reports[${index}]`);
	if (!Array.isArray(raw.sections) || !Array.isArray(raw.sources))
		throw new AppError("INVALID_INPUT", 400, "报告章节或来源格式不正确");
	if (raw.reportType !== undefined && !["initial", "analysis", "8d"].includes(String(raw.reportType)))
		throw new AppError("INVALID_INPUT", 400, "报告类型无效");
	const sections: CaseReportSection[] = raw.sections.map((item, sectionIndex) => {
		const section = ensurePlainObject(item, `reports[${index}].sections[${sectionIndex}]`);
		return {
			images: Array.isArray(section.images)
				? section.images.map((entry) => {
						const image = ensurePlainObject(entry, "报告图片");
						return {
							attachmentId: text(image.attachmentId, "来源附件", true, 100),
							page: integer(image.page, "来源页码"),
							name: text(image.name, "图片名称", true, 200),
							caption: text(image.caption, "图注", false, 300),
						};
					})
				: undefined,
			title: text(section.title, "报告章节标题", true, 200),
			text: text(section.text, "报告章节内容", false, 10000),
		};
	});
	const sources: CaseReportSource[] = raw.sources.map((item, sourceIndex) => {
		const source = ensurePlainObject(item, `reports[${index}].sources[${sourceIndex}]`);
		return {
			id: text(source.id, "报告来源编号", true, 100),
			title: text(source.title, "报告来源标题", true, 200),
			source: text(source.source, "报告来源", true, 500),
			location: text(source.location, "报告来源位置", false, 500),
		};
	});
	const exports = Array.isArray(raw.exports)
		? raw.exports.map((item, exportIndex) => {
				const file = ensurePlainObject(item, `reports[${index}].exports[${exportIndex}]`);
				const format = text(file.format, "导出格式", true, 10);
				if (format !== "pdf" && format !== "pptx") throw new AppError("INVALID_INPUT", 400, "报告导出格式不合法");
				return {
					id: text(file.id, "导出编号", true, 100),
					format: format as "pdf" | "pptx",
					createdAt: dateText(file.createdAt, "导出时间", new Date().toISOString()),
					byteLength: integer(file.byteLength, "导出文件大小"),
					fileName: text(file.fileName, "导出文件名", true, 255),
				};
			})
		: [];
	return Object.assign(raw, {
		id: text(raw.id, `reports[${index}].id`, true, 100),
		title: text(raw.title, `reports[${index}].title`, true, 300),
		createdAt: dateText(raw.createdAt, `reports[${index}].createdAt`, new Date().toISOString()),
		sections,
		sources,
		exports,
	});
}

function validateActivity(value: unknown, index: number): CaseActivity {
	const raw = ensurePlainObject(value, `activity[${index}]`);
	return {
		text: text(raw.text, `activity[${index}].text`, true, 500),
		at: dateText(raw.at, `activity[${index}].at`, new Date().toISOString()),
	};
}

function validateAttachment(value: unknown, index: number): CaseAttachment {
	const raw = ensurePlainObject(value, `attachments[${index}]`);
	const result: CaseAttachment = {
		id: text(raw.id, `attachments[${index}].id`, true, 100),
		name: text(raw.name, `attachments[${index}].name`, true, 255),
		type: text(raw.type, `attachments[${index}].type`, false, 200),
		byteLength: integer(raw.byteLength, `attachments[${index}].byteLength`, 0),
		excerpt: text(raw.excerpt, `attachments[${index}].excerpt`, false, MAX_TEXT_CHARS),
		location: text(raw.location, `attachments[${index}].location`, false, 500),
	};
	if (raw.records !== undefined) {
		if (!Array.isArray(raw.records)) throw new AppError("INVALID_INPUT", 400, "附件记录格式不正确");
		result.records = raw.records.slice(0, 300).map((record, recordIndex) => {
			const item = ensurePlainObject(record, `attachments[${index}].records[${recordIndex}]`);
			const timestamp = optionalText(item.timestamp, "记录时间", 100);
			const fields = item.fields === undefined ? undefined : ensurePlainObject(item.fields, "记录字段");
			return {
				line: integer(item.line, "附件行号", 0),
				text: text(item.text, "附件行内容", false, 1000),
				...(timestamp ? { timestamp } : {}),
				...(fields
					? {
							fields: Object.fromEntries(
								Object.entries(fields).map(([key, value]) => [
									text(key, "记录字段名", true, 100),
									text(value, "记录字段值", false, 1000),
								]),
							),
						}
					: {}),
			};
		});
	}
	if (raw.fields !== undefined) {
		const fields = ensurePlainObject(raw.fields, `attachments[${index}].fields`);
		result.fields = Object.fromEntries(
			Object.entries(fields).map(([key, value]) => [
				text(key, "附件字段名", true, 100),
				text(value, "附件字段值", false, 1000),
			]),
		);
	}
	return Object.assign(result, raw);
}

function validateClosure(value: unknown): CaseClosure {
	const raw = ensurePlainObject(value, "closure");
	const status = text(raw.status, "closure.status", true, 30);
	if (!["open", "conditional", "closed"].includes(status)) throw new AppError("INVALID_INPUT", 400, "结案状态不合法");
	for (const key of ["validation", "prevention", "reportIssued"]) {
		if (raw[key] !== undefined && typeof raw[key] !== "boolean")
			throw new AppError("INVALID_INPUT", 400, "请核对结案检查项");
	}
	return Object.assign({ status: status as CaseClosure["status"] }, raw);
}

function validateKnowledgeCandidate(value: unknown, index: number): CaseKnowledgeCandidate {
	const raw = ensurePlainObject(value, `knowledgeCandidates[${index}]`);
	const status = text(raw.status, "知识审核状态", true, 30);
	if (!knowledgeStatuses.has(status)) throw new AppError("INVALID_INPUT", 400, "知识审核状态不合法");
	return {
		id: text(raw.id, "候选编号", true, 100),
		title: text(raw.title, "知识标题", true, 300),
		content: text(raw.content, "知识内容", true, 5000),
		scope: text(raw.scope, "适用范围", false, 1000),
		evidenceIds: stringArray(raw.evidenceIds ?? [], "候选证据"),
		status: status as CaseKnowledgeCandidate["status"],
		createdAt: dateText(raw.createdAt, "创建时间", new Date().toISOString()),
		...(raw.reviewNote === undefined ? {} : { reviewNote: text(raw.reviewNote, "审核意见", false, 2000) }),
	};
}

function validateCase(caseRecord: ComplaintCase): ComplaintCase {
	if (!caseIdPattern.test(caseRecord.id)) throw new AppError("CASE_CORRUPTED", 500);
	if (!severities.has(caseRecord.severity) || !stages.has(caseRecord.stage)) throw new AppError("CASE_CORRUPTED", 500);
	if (caseRecord.productionDateStatus && !["confirmed", "needs-review"].includes(caseRecord.productionDateStatus))
		throw new AppError("CASE_CORRUPTED", 500);
	if (
		caseRecord.quantityTotal !== undefined &&
		caseRecord.quantity !== undefined &&
		caseRecord.quantityTotal < caseRecord.quantity
	)
		throw new AppError("CASE_CORRUPTED", 500);
	const evidenceIds = new Set(caseRecord.evidence.map((item) => item.id));
	if (evidenceIds.size !== caseRecord.evidence.length) throw new AppError("INVALID_INPUT", 400, "证据编号重复");
	const attachmentIds = new Set(caseRecord.attachments.map((item) => item.id));
	if (attachmentIds.size !== caseRecord.attachments.length) throw new AppError("INVALID_INPUT", 400, "附件编号重复");
	for (const hypothesis of caseRecord.hypotheses) {
		for (const evidenceId of [...hypothesis.supportIds, ...hypothesis.counterIds])
			if (!evidenceIds.has(evidenceId))
				throw new AppError("INVALID_INPUT", 400, `假设引用了不存在的证据：${evidenceId}`);
	}
	for (const report of caseRecord.reports)
		for (const source of report.sources)
			if (!evidenceIds.has(source.id))
				throw new AppError("INVALID_INPUT", 400, `报告引用了不存在的证据：${source.id}`);
	for (const evidence of caseRecord.evidence)
		if (evidence.attachmentId && !attachmentIds.has(evidence.attachmentId))
			throw new AppError("INVALID_INPUT", 400, `证据关联了不存在的附件：${evidence.attachmentId}`);
	for (const candidate of caseRecord.knowledgeCandidates ?? [])
		for (const evidenceId of candidate.evidenceIds)
			if (!evidenceIds.has(evidenceId)) throw new AppError("INVALID_INPUT", 400, "知识候选引用了不存在的证据");
	return caseRecord;
}

export class CaseStore {
	readonly dataDir: string;
	constructor(dataDir: string) {
		this.dataDir = dataDir;
	}
	private ownerRoot(ownerId: string): string {
		const ownerKey = createHash("sha256").update(ownerId).digest("hex");
		return join(this.dataDir, "owners", ownerKey, "cases");
	}
	private casePath(ownerId: string, caseId: string): string {
		if (!caseIdPattern.test(caseId)) throw new AppError("INVALID_INPUT", 400);
		return join(this.ownerRoot(ownerId), `${caseId}.json`);
	}
	private read(ownerId: string, caseId: string): ComplaintCase {
		const path = this.casePath(ownerId, caseId);
		if (!existsSync(path)) throw new AppError("CASE_NOT_FOUND", 404);
		try {
			const persisted = JSON.parse(readFileSync(path, "utf8")) as PersistedCase;
			if (persisted.schemaVersion !== 1 || persisted.ownerId !== ownerId) throw new Error("Invalid owner");
			return validateCase(persisted.case);
		} catch (error) {
			if (error instanceof AppError) throw error;
			throw new AppError("CASE_RECOVERY_FAILED", 500);
		}
	}
	private write(ownerId: string, caseRecord: ComplaintCase): ComplaintCase {
		validateCase(caseRecord);
		atomicJson(this.casePath(ownerId, caseRecord.id), {
			schemaVersion: 1,
			ownerId,
			case: caseRecord,
		} satisfies PersistedCase);
		return caseRecord;
	}
	private addActivity(caseRecord: ComplaintCase, message: string): void {
		caseRecord.activity = [{ text: message, at: new Date().toISOString() }, ...caseRecord.activity].slice(0, 100);
	}
	list(ownerId: string): ComplaintCase[] {
		const root = this.ownerRoot(ownerId);
		if (!existsSync(root)) return [];
		return readdirSync(root)
			.filter((name) => name.endsWith(".json") && caseIdPattern.test(name.slice(0, -5)))
			.map((name) => this.read(ownerId, name.slice(0, -5)))
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
	}
	get(ownerId: string, caseId: string): ComplaintCase {
		return this.read(ownerId, caseId);
	}
	// 以来源会话和请求做幂等键保存待验证假设，保留案件中的其它字段和用户新增资料。
	saveHypothesis(ownerId: string, caseId: string, hypothesis: CaseHypothesis): CaseHypothesis {
		const current = this.read(ownerId, caseId);
		const existing = current.hypotheses.find(
			(item) =>
				item.sourceSessionId === hypothesis.sourceSessionId && item.sourceRequestId === hypothesis.sourceRequestId,
		);
		if (existing) return existing;
		const next = validateHypothesis(hypothesis, current.hypotheses.length);
		current.hypotheses = [...current.hypotheses, next];
		current.updatedAt = new Date().toISOString();
		this.addActivity(current, `已从聊天助手保存待验证假设：${next.title}`);
		this.write(ownerId, current);
		return next;
	}
	ensureInitialCases(ownerId: string, sourceDir: string): ComplaintCase[] {
		const existing = this.list(ownerId);
		for (const seed of initialCases) {
			const index = existing.findIndex((item) => item.number === seed.number);
			if (index >= 0) {
				const current = existing[index]!;
				// 只补齐由种子创建的案件；用户自建的同编号案件保持原样。
				if (current.id === seed.seedId && (current.seedRevision ?? 1) < seed.seedRevision) {
					const attachment = current.attachments.find((item) => item.name === seed.attachmentName);
					if (attachment) {
						const storedPath = join(this.ownerRoot(ownerId), current.id, "attachments", `${attachment.id}.bin`);
						const bytes = existsSync(storedPath) ? readFileSync(storedPath) : null;
						existing[index] = this.upgradeSeedCase(ownerId, current, seed, attachment.id, bytes);
					}
				}
				continue;
			}
			const sourcePath = seedAttachmentPath(sourceDir, seed.attachmentName);
			if (!existsSync(sourcePath)) throw new AppError("SOURCE_REPORT_UNAVAILABLE", 503, "真实客诉原始报告不可读取");
			const attachmentId = `att-seed-${seed.number.toLowerCase()}`;
			const caseRecord = buildInitialCase(seed, attachmentId);
			const recordPath = this.casePath(ownerId, caseRecord.id);
			if (existsSync(recordPath)) {
				const collision = this.read(ownerId, caseRecord.id);
				if (collision.number !== seed.number)
					throw new AppError("SEED_CASE_CONFLICT", 409, "真实案件编号与已有记录冲突");
				continue;
			}
			const bytes = readFileSync(sourcePath);
			const directory = join(this.ownerRoot(ownerId), caseRecord.id, "attachments");
			mkdirSync(directory, { recursive: true, mode: 0o700 });
			const attachmentPath = join(directory, `${attachmentId}.bin`);
			if (!existsSync(attachmentPath)) writeFileSync(attachmentPath, bytes, { flag: "wx", mode: 0o600 });
			// 首次初始化也执行真实解析，避免种子附件停留在“未解析”状态。
			caseRecord.attachments[0] = applyAttachmentExtraction(
				caseRecord.attachments[0]!,
				readFileSync(attachmentPath),
			);
			this.write(ownerId, caseRecord);
			existing.push(caseRecord);
		}
		return existing.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
	}
	// 种子资料升级只补齐报告字段、证据、原因和措施，保留用户新增的证据、报告、知识候选和阶段进度。
	private upgradeSeedCase(
		ownerId: string,
		current: ComplaintCase,
		seed: (typeof initialCases)[number],
		attachmentId: string,
		attachmentBytes: Buffer | null,
	): ComplaintCase {
		const next = structuredClone(current) as ComplaintCase;
		// 种子升级时重新解析原件，让旧案件也能获得真实的页数与文本记录。
		if (attachmentBytes) {
			next.attachments = next.attachments.map((item) =>
				item.id === attachmentId ? applyAttachmentExtraction(item, attachmentBytes) : item,
			);
		}
		const seedEvidence = seed.evidence.map((item) => ({ ...item, attachmentId }));
		// 种子编号前缀用于区分报告自带内容与用户新增内容，避免重复或丢失人工记录。
		next.evidence = [...seedEvidence, ...next.evidence.filter((item) => !item.id.startsWith("ev-seed-"))];
		next.hypotheses = [...seed.hypotheses, ...next.hypotheses.filter((item) => !item.id.startsWith("hyp-seed-"))];
		next.actions = [...seed.actions, ...next.actions.filter((item) => !item.id.startsWith("act-seed-"))];
		next.stageNotes = { ...next.stageNotes, ...seed.stageNotes };
		const seeded = next as unknown as Record<string, unknown>;
		for (const field of [
			"title",
			"customer",
			"part",
			"customerPart",
			"batch",
			"productionDate",
			"productionDateStatus",
			"description",
			"spec",
			"measured",
			"quantity",
			"quantityTotal",
			"defectRate",
			"owner",
			"severity",
		] as const) {
			if (seed[field] !== undefined) seeded[field] = seed[field];
		}
		next.seedRevision = seed.seedRevision;
		const now = new Date().toISOString();
		next.updatedAt = now;
		// 同一版本升级重复执行时保留一条说明，避免动态时间线出现重复记录。
		next.activity = [
			{ text: "已补充原始报告 D1–D7 资料", at: now },
			{ text: "案件信息已更新", at: now },
			...next.activity.filter((item) => item.text !== "已补充原始报告 D1–D7 资料" && item.text !== "案件信息已更新"),
		].slice(0, 100);
		return this.write(ownerId, next);
	}
	create(ownerId: string, input: CaseCreateInput): ComplaintCase {
		const now = new Date().toISOString();
		const existing = this.list(ownerId);
		const number =
			optionalText(input.number, "案件号", 100) ??
			`CS${now.slice(0, 10).replaceAll("-", "")}${String(existing.length + 1).padStart(3, "0")}`;
		const severity = text(input.severity ?? "major", "严重度", true, 30);
		const stage = text(input.stage ?? "D1", "阶段", true, 10);
		if (!severities.has(severity as CaseSeverity)) throw new AppError("INVALID_INPUT", 400, "严重度不合法");
		if (!stages.has(stage as CaseStage)) throw new AppError("INVALID_INPUT", 400, "阶段不合法");
		if (stage === "D7" || stage === "D8")
			throw new AppError("STAGE_PREREQUISITE_MISSING", 409, "请先建案并确认改善效果");
		const caseRecord: ComplaintCase = {
			id: randomUUID(),
			number,
			title: text(input.title ?? "新客诉案件", "标题", true, 300),
			customer: text(input.customer ?? "", "客户", false, 300),
			part: text(input.part ?? "", "料号", false, 300),
			customerPart: text(input.customerPart ?? "", "客户料号", false, 300),
			batch: text(input.batch ?? "", "批次", false, 100),
			productionDate: text(input.productionDate ?? "", "生产日期", false, 100),
			productionDateStatus: input.productionDateStatus === "needs-review" ? "needs-review" : "confirmed",
			description: text(input.description ?? "", "问题描述", false, 5000),
			spec: text(input.spec ?? "", "规格", false, 500),
			measured: text(input.measured ?? "", "实测", false, 500),
			...(input.quantity === undefined ? {} : { quantity: integer(input.quantity, "数量") }),
			...(input.quantityTotal === undefined ? {} : { quantityTotal: integer(input.quantityTotal, "总数") }),
			owner: text(input.owner ?? "", "负责人", false, 200),
			severity: severity as CaseSeverity,
			stage: stage as CaseStage,
			createdAt: now,
			updatedAt: now,
			evidence: [],
			hypotheses: [],
			actions: [],
			reports: [],
			activity: [{ text: "已创建案件", at: now }],
			stageNotes: {},
			attachments: [],
			knowledgeCandidates: [],
			closure: { status: "open" },
		};
		return this.write(ownerId, caseRecord);
	}
	update(ownerId: string, caseId: string, input: CasePatchInput): ComplaintCase {
		const current = this.read(ownerId, caseId);
		if (input.updatedAt !== undefined && input.updatedAt !== current.updatedAt)
			throw new AppError("CASE_CONFLICT", 409, "案件已被其他操作更新");
		const next = structuredClone(current) as ComplaintCase;
		const scalar: Array<keyof CaseCreateInput> = [
			"number",
			"title",
			"customer",
			"part",
			"customerPart",
			"batch",
			"productionDate",
			"description",
			"spec",
			"measured",
			"owner",
		];
		for (const field of scalar)
			if (input[field] !== undefined)
				(next[field] as string) = text(input[field], field, false, field === "description" ? 5000 : 1000);
		if (input.quantity !== undefined) next.quantity = integer(input.quantity, "数量");
		if (input.quantityTotal !== undefined) next.quantityTotal = integer(input.quantityTotal, "总数");
		if (next.quantityTotal !== undefined && next.quantity !== undefined && next.quantityTotal < next.quantity)
			throw new AppError("INVALID_INPUT", 400, "不良数量不能大于总数");
		if (input.severity !== undefined) {
			if (!severities.has(input.severity as CaseSeverity)) throw new AppError("INVALID_INPUT", 400, "严重度不合法");
			next.severity = input.severity as CaseSeverity;
		}
		if (input.productionDateStatus !== undefined) {
			if (input.productionDateStatus !== "confirmed" && input.productionDateStatus !== "needs-review")
				throw new AppError("INVALID_INPUT", 400, "生产日期状态不合法");
			next.productionDateStatus = input.productionDateStatus;
		}
		if (input.stage !== undefined) {
			if (!stages.has(input.stage as CaseStage)) throw new AppError("INVALID_INPUT", 400, "阶段不合法");
			next.stage = input.stage as CaseStage;
		}
		if (input.evidence !== undefined) {
			if (!Array.isArray(input.evidence)) throw new AppError("INVALID_INPUT", 400, "证据必须是数组");
			next.evidence = input.evidence.map(validateEvidence);
		}
		if (input.hypotheses !== undefined) {
			if (!Array.isArray(input.hypotheses)) throw new AppError("INVALID_INPUT", 400, "假设必须是数组");
			next.hypotheses = input.hypotheses.map(validateHypothesis);
		}
		if (input.actions !== undefined) {
			if (!Array.isArray(input.actions)) throw new AppError("INVALID_INPUT", 400, "措施必须是数组");
			next.actions = input.actions.map(validateAction);
		}
		if (input.reports !== undefined) {
			if (!Array.isArray(input.reports)) throw new AppError("INVALID_INPUT", 400, "报告必须是数组");
			next.reports = input.reports.map(validateReport);
		}
		if (input.activity !== undefined) {
			if (!Array.isArray(input.activity)) throw new AppError("INVALID_INPUT", 400, "活动必须是数组");
			next.activity = input.activity.map(validateActivity);
		}
		if (input.stageNotes !== undefined) {
			const notes = ensurePlainObject(input.stageNotes, "stageNotes");
			next.stageNotes = Object.fromEntries(
				Object.entries(notes).map(([key, value]) => [
					text(key, "阶段", true, 20),
					text(value, "阶段说明", false, 3000),
				]),
			);
		}
		if (input.attachments !== undefined) {
			if (!Array.isArray(input.attachments)) throw new AppError("INVALID_INPUT", 400, "附件必须是数组");
			next.attachments = input.attachments.map(validateAttachment);
		}
		// 在同一次保存中校验阶段与结案状态，兼容只提交检查项的旧客户端。
		if (input.closure !== undefined) {
			next.closure = validateClosure(input.closure);
			if (input.stage === undefined) {
				if (next.closure.status === "closed") next.stage = "D8";
				else if (next.stage === "D8" || next.stage === "D7") next.stage = next.closure.validation ? "D7" : "D6";
				else if (next.closure.validation && (next.stage === "D5" || next.stage === "D6")) next.stage = "D7";
			}
		}
		if (input.stage !== undefined || input.closure !== undefined) {
			if (next.stage === "D7" && next.closure?.validation !== true)
				throw new AppError("STAGE_PREREQUISITE_MISSING", 409, "请先确认改善效果");
			if ((next.stage === "D8" || next.closure?.status === "closed") && !(next.stage === "D8" && isClosed(next)))
				throw new AppError("STAGE_PREREQUISITE_MISSING", 409, "请在结案检查中确认效果验证、预防再发及报告签发");
		}
		if (input.knowledgeCandidates !== undefined) {
			if (!Array.isArray(input.knowledgeCandidates)) throw new AppError("INVALID_INPUT", 400, "知识候选必须是数组");
			next.knowledgeCandidates = input.knowledgeCandidates.map(validateKnowledgeCandidate);
		}
		next.updatedAt = new Date().toISOString();
		const activity =
			isClosed(next) !== isClosed(current)
				? isClosed(next)
					? "案件已结案"
					: "案件已重开"
				: stageName(current.stage) !== stageName(next.stage)
					? `阶段变更为${stageName(next.stage)}`
					: "案件信息已更新";
		this.addActivity(next, activity);
		return this.write(ownerId, next);
	}
	remove(ownerId: string, caseId: string): void {
		this.read(ownerId, caseId);
		rmSync(this.casePath(ownerId, caseId), { force: true });
		rmSync(join(this.ownerRoot(ownerId), caseId), { recursive: true, force: true });
	}
	saveAttachment(ownerId: string, caseId: string, input: AttachmentInput): CaseAttachment {
		const current = this.read(ownerId, caseId);
		const name = text(input.name, "附件名称", true, 255);
		const type = text(input.type ?? "application/octet-stream", "附件类型", false, 200);
		if (typeof input.base64 !== "string" || !input.base64)
			throw new AppError("INVALID_INPUT", 400, "附件内容不能为空");
		const encoded = input.base64.includes(",") ? input.base64.slice(input.base64.indexOf(",") + 1) : input.base64;
		if (!/^[A-Za-z0-9+/=\r\n]+$/.test(encoded)) throw new AppError("INVALID_INPUT", 400, "附件内容不是有效 Base64");
		const buffer = Buffer.from(encoded, "base64");
		if (!buffer.length || buffer.length > MAX_ATTACHMENT_BYTES)
			throw new AppError("INVALID_INPUT", 413, "附件大小必须在 1B 到 8MB 之间");
		const attachmentId = `att-${randomUUID()}`;
		const attachment = applyAttachmentExtraction(
			{
				id: attachmentId,
				name,
				type,
				byteLength: buffer.length,
				excerpt: "",
				location: `附件：${name}`,
			},
			buffer,
		);
		const directory = join(this.ownerRoot(ownerId), caseId, "attachments");
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		writeFileSync(join(directory, `${attachmentId}.bin`), buffer, { flag: "wx", mode: 0o600 });
		current.attachments.push(attachment);
		current.updatedAt = new Date().toISOString();
		this.addActivity(current, `已加入附件：${name}`);
		this.write(ownerId, current);
		return attachment;
	}
	attachmentBytes(
		ownerId: string,
		caseId: string,
		attachmentId: string,
	): { bytes: Buffer; name: string; type: string } {
		const current = this.read(ownerId, caseId);
		const attachment = current.attachments.find((item) => item.id === attachmentId);
		if (!attachment) throw new AppError("ATTACHMENT_NOT_FOUND", 404);
		const path = join(this.ownerRoot(ownerId), caseId, "attachments", `${attachmentId}.bin`);
		if (!existsSync(path)) throw new AppError("ATTACHMENT_NOT_FOUND", 404);
		return { bytes: readFileSync(path), name: attachment.name, type: attachment.type || "application/octet-stream" };
	}
	saveReportExport(
		ownerId: string,
		caseId: string,
		reportId: string,
		format: "pdf" | "pptx",
		bytes: Buffer,
	): CaseReportExport {
		const current = this.read(ownerId, caseId);
		const report = current.reports.find((item) => item.id === reportId);
		if (!report) throw new AppError("REPORT_NOT_FOUND", 404);
		const exportEntry = {
			id: randomUUID(),
			format,
			createdAt: new Date().toISOString(),
			byteLength: bytes.byteLength,
			fileName: `${report.title.replace(/[<>:"/\\|?*\r\n]/g, "_").slice(0, 100) || "客诉报告"}.${format}`,
		};
		const path = this.reportExportPath(ownerId, caseId, reportId, exportEntry.id, format);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
		report.exports = [...(report.exports ?? []), exportEntry];
		current.updatedAt = new Date().toISOString();
		this.addActivity(current, `已导出报告 ${format.toUpperCase()}`);
		this.write(ownerId, current);
		return exportEntry;
	}
	reportExportBytes(
		ownerId: string,
		caseId: string,
		reportId: string,
		exportId: string,
	): { bytes: Buffer; fileName: string; format: "pdf" | "pptx" } {
		const current = this.read(ownerId, caseId);
		const report = current.reports.find((item) => item.id === reportId);
		const exported = report?.exports?.find((item) => item.id === exportId);
		if (!report || !exported) throw new AppError("REPORT_EXPORT_NOT_FOUND", 404);
		const path = this.reportExportPath(ownerId, caseId, reportId, exportId, exported.format);
		if (!existsSync(path)) throw new AppError("REPORT_EXPORT_NOT_FOUND", 404);
		return { bytes: readFileSync(path), fileName: exported.fileName, format: exported.format };
	}
	private reportExportPath(
		ownerId: string,
		caseId: string,
		reportId: string,
		exportId: string,
		format: "pdf" | "pptx",
	): string {
		const reportKey = createHash("sha256").update(reportId).digest("hex");
		if (!/^[0-9a-f-]{36}$/i.test(exportId)) throw new AppError("INVALID_INPUT", 400);
		return join(this.ownerRoot(ownerId), caseId, "reports", reportKey, `${exportId}.${format}`);
	}
	static sources(caseRecord: ComplaintCase): Source[] {
		return caseRecord.evidence.map((item) => ({
			evidenceId: item.id,
			sourceType: "local",
			title: item.title,
			text: item.excerpt,
			documentId: item.attachmentId,
			page: Number(item.location.match(/第\s*(\d+)\s*页/)?.[1]) || undefined,
		}));
	}
	analyze(ownerId: string, caseId: string): ComplaintCase {
		const current = this.read(ownerId, caseId);
		const next = structuredClone(current) as ComplaintCase;
		const alarmEvidence = next.evidence.filter((item) =>
			/断刀|报警|equipment_alarms/i.test(`${item.title} ${item.source} ${item.excerpt}`),
		);
		const hypothesis = next.hypotheses.find((item) => item.category === "occurrence");
		if (hypothesis) {
			hypothesis.supportIds = alarmEvidence.map((item) => item.id);
			hypothesis.status = alarmEvidence.length > 0 ? "supported" : "pending";
			hypothesis.rationale =
				alarmEvidence.length > 0
					? `当前证据包含 ${alarmEvidence.map((item) => item.id).join("、")}，记录内容与断刀方向相关。`
					: "当前证据尚未包含设备报警或断刀记录，该方向仍待验证。";
			hypothesis.check =
				alarmEvidence.length > 0
					? "核对断刀记录对应的批次范围，并补充精修锣带分段证据。"
					: "查询相关批次的设备报警与精修锣带分段。";
		}
		const activity =
			alarmEvidence.length > 0 ? "Agent 已根据新增证据更新发生原因建议" : "Agent 已根据当前证据更新调查建议";
		this.addActivity(next, activity);
		next.updatedAt = new Date().toISOString();
		return this.write(ownerId, next);
	}
}
