import { AppError } from "../contracts/protocol.ts";
import type { CaseAttachment, CaseAttachmentRecord, ComplaintCase } from "./types.ts";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_TERM_CHARS = 200;
const BATCH_FIELD_NAMES = new Set([
	"batch",
	"batchno",
	"batchnumber",
	"lot",
	"lotno",
	"lotnumber",
	"批次",
	"批号",
	"批次号",
	"批次编号",
]);

export type CaseQueryScope = "case" | "assistant";
export type CaseQueryStatus = "ok" | "no_match" | "unavailable";

export interface CaseQueryRequest {
	term?: unknown;
	attachmentId?: unknown;
	from?: unknown;
	to?: unknown;
	batch?: unknown;
	scope?: unknown;
	limit?: unknown;
}

export interface CaseQueryFilters {
	term: string;
	attachmentId?: string;
	from?: string;
	to?: string;
	batch?: string;
	scope: CaseQueryScope;
}

export interface CaseQuerySource {
	attachmentId: string;
	name: string;
	location: string;
}

export interface CaseQueryHit {
	source: CaseQuerySource;
	row: number;
	businessTime?: string;
	text: string;
	fields?: Record<string, string>;
}

export interface CaseQueryResponse {
	status: CaseQueryStatus;
	filters: CaseQueryFilters;
	results: CaseQueryHit[];
	total: number;
	truncated: boolean;
	parsedAttachmentCount: number;
	unavailableReason?: "no_attachments" | "attachment_not_found" | "no_parsed_attachments" | "batch_unavailable";
}

interface ParsedAttachment {
	attachment: CaseAttachment;
	records: CaseAttachmentRecord[];
}

function text(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

function normalized(value: unknown): string {
	return text(value).toLocaleLowerCase("zh-CN");
}

function boundedTerm(value: unknown): string {
	const result = text(value);
	if (result.length > MAX_TERM_CHARS) throw new AppError("INVALID_INPUT", 400, "查询关键词过长");
	return result;
}

function dateFilter(value: unknown, field: string): string | undefined {
	const result = text(value);
	if (!result) return undefined;
	if (!Number.isFinite(Date.parse(result))) throw new AppError("INVALID_INPUT", 400, `${field}不是有效时间`);
	return result;
}

function queryFilters(request: CaseQueryRequest): {
	filters: CaseQueryFilters;
	from: number;
	to: number;
	limit: number;
} {
	const scope = request.scope === undefined ? "case" : text(request.scope);
	if (scope !== "case" && scope !== "assistant") throw new AppError("INVALID_INPUT", 400, "查询范围不合法");
	const fromText = dateFilter(request.from, "开始时间");
	const toText = dateFilter(request.to, "结束时间");
	const from = fromText ? Date.parse(fromText) : -Infinity;
	const to = toText ? Date.parse(toText) : Infinity;
	if (from > to) throw new AppError("INVALID_INPUT", 400, "开始时间不能晚于结束时间");
	const requestedLimit = request.limit === undefined ? DEFAULT_LIMIT : Number(request.limit);
	if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > MAX_LIMIT)
		throw new AppError("INVALID_INPUT", 400, `查询条数必须在 1 到 ${MAX_LIMIT} 之间`);
	const batch = text(request.batch);
	const attachmentId = text(request.attachmentId);
	return {
		filters: {
			term: boundedTerm(request.term),
			...(attachmentId ? { attachmentId } : {}),
			...(fromText ? { from: fromText } : {}),
			...(toText ? { to: toText } : {}),
			...(batch ? { batch } : {}),
			scope: scope as CaseQueryScope,
		},
		from,
		to,
		limit: requestedLimit,
	};
}

function fieldValue(fields: Record<string, string> | undefined, names: Set<string>): string {
	if (!fields) return "";
	for (const [key, value] of Object.entries(fields)) {
		if (names.has(normalized(key).replace(/[ _-]/g, ""))) return text(value);
	}
	return "";
}

function recordBatch(record: CaseAttachmentRecord): string {
	// CSV 的附件摘要来自第一条数据，不能据此推断其他行的批次。
	return (
		fieldValue(record.fields, BATCH_FIELD_NAMES) ||
		text(
			record.text.match(
				/(?:批次号|批次|批号|\b(?:batch|lot)(?:\s*no\.?)?)(?:\s*[:：#]\s*|\s+)([A-Za-z0-9_-]+)/i,
			)?.[1],
		)
	);
}

function recordTime(record: CaseAttachmentRecord): string {
	return text(record.timestamp) || text("date" in record ? record.date : undefined);
}

function isReportAttachment(attachment: CaseAttachment): boolean {
	return /(?:presentation|powerpoint|pptx?)|\.pptx?$/i.test(`${attachment.type} ${attachment.name}`);
}

function parsedAttachment(attachment: CaseAttachment): ParsedAttachment | null {
	if (attachment.parseStatus === "unsupported" || !Array.isArray(attachment.records)) return null;
	return { attachment, records: attachment.records };
}

function containsTerm(record: CaseAttachmentRecord, term: string): boolean {
	if (!term) return true;
	const values = [record.text, ...Object.entries(record.fields || {}).flat()];
	return values.some((value) => normalized(value).includes(normalized(term)));
}

function withinTime(record: CaseAttachmentRecord, from: number, to: number): boolean {
	if (from === -Infinity && to === Infinity) return true;
	const timestamp = Date.parse(recordTime(record));
	return Number.isFinite(timestamp) && timestamp >= from && timestamp <= to;
}

function resultFor(attachment: CaseAttachment, record: CaseAttachmentRecord): CaseQueryHit {
	const unit = isReportAttachment(attachment) ? "页" : "行";
	const baseLocation = text(attachment.location) || `附件：${attachment.name}`;
	const businessTime = recordTime(record);
	return {
		source: {
			attachmentId: attachment.id,
			name: attachment.name,
			location: `${baseLocation} · 第 ${record.line} ${unit}`,
		},
		row: record.line,
		...(businessTime ? { businessTime } : {}),
		text: text(record.text),
		...(record.fields ? { fields: record.fields } : {}),
	};
}

/**
 * 在当前案件的附件解析结果中执行受控检索。案件范围与助手范围共用此函数，避免两套筛选规则产生不同证据。
 * 未确认的结果只作为查询命中返回，写入正式证据链仍由调用方完成人工确认。
 */
export function searchCaseAttachments(caseRecord: ComplaintCase, request: CaseQueryRequest = {}): CaseQueryResponse {
	const { filters, from, to, limit } = queryFilters(request);
	const attachments = Array.isArray(caseRecord.attachments) ? caseRecord.attachments : [];
	if (filters.scope === "assistant" && !text(caseRecord.batch)) {
		return {
			status: "unavailable",
			filters,
			results: [],
			total: 0,
			truncated: false,
			parsedAttachmentCount: 0,
			unavailableReason: "batch_unavailable",
		};
	}
	if (!attachments.length) {
		return {
			status: "unavailable",
			filters,
			results: [],
			total: 0,
			truncated: false,
			parsedAttachmentCount: 0,
			unavailableReason: "no_attachments",
		};
	}
	const selected = filters.attachmentId
		? attachments.filter((attachment) => attachment.id === filters.attachmentId)
		: attachments;
	if (filters.attachmentId && !selected.length) {
		return {
			status: "unavailable",
			filters,
			results: [],
			total: 0,
			truncated: false,
			parsedAttachmentCount: 0,
			unavailableReason: "attachment_not_found",
		};
	}
	const parsed = selected.map(parsedAttachment).filter((item): item is ParsedAttachment => item !== null);
	if (!parsed.length) {
		return {
			status: "unavailable",
			filters,
			results: [],
			total: 0,
			truncated: false,
			parsedAttachmentCount: 0,
			unavailableReason: "no_parsed_attachments",
		};
	}
	const effectiveBatch = filters.scope === "assistant" ? text(caseRecord.batch) : filters.batch;
	const hits = parsed.flatMap(({ attachment, records }) => {
		// 单一案件附件若没有任何行记录批次，就把文件视为当前案件资料；含批次列的文件必须逐行精确匹配。
		const hasExplicitBatches = records.some((record) => recordBatch(record));
		return records
			.filter(
				(record) =>
					containsTerm(record, filters.term) &&
					withinTime(record, from, to) &&
					(!effectiveBatch ||
						(recordBatch(record)
							? normalized(recordBatch(record)) === normalized(effectiveBatch)
							: !hasExplicitBatches)),
			)
			.map((record) => resultFor(attachment, record));
	});
	const total = hits.length;
	return {
		status: total ? "ok" : "no_match",
		filters: effectiveBatch && effectiveBatch !== filters.batch ? { ...filters, batch: effectiveBatch } : filters,
		results: hits.slice(0, limit),
		total,
		truncated: total > limit,
		parsedAttachmentCount: parsed.length,
	};
}
