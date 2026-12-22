import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { AppError, requireId } from "../contracts/protocol.ts";
import { atomicJson } from "../sessions/session-store.ts";

import { reviewExamples } from "./examples.ts";

export type ReviewDecision = "pending" | "missing" | "match" | "difference";

export interface ReviewClause {
	id: string;
	item: string;
	customer: string;
	reference: string;
	source: string;
	decision: ReviewDecision;
	note: string;
}

export interface ReviewControl {
	clauseId: string;
	process: string;
	method: string;
	frequency: string;
	disposition: string;
	limit: string;
	aoi: string;
}

export interface ReviewDocument {
	internal?: boolean;
	id: string;
	name: string;
	text: string;
}
export interface ReviewSuggestion {
	clauseId: string;
	decision: ReviewDecision;
	risk: string;
	action: string;
	evidence: string;
}
export interface ReviewTask {
	documents?: ReviewDocument[];
	suggestions?: ReviewSuggestion[];
	id: string;
	revision: number;
	title: string;
	part: string;
	customerRevision: string;
	clauses: ReviewClause[];
	controls: ReviewControl[];
	updatedAt: string;
}

export interface ReviewCreateInput {
	title: string;
	part?: string;
	customerRevision?: string;
}

export interface ReviewUpdateInput {
	revision: number;
	title: string;
	part?: string;
	customerRevision?: string;
	clauses: ReviewClause[];
	controls: ReviewControl[];
}

interface PersistedReview {
	schemaVersion: 1;
	ownerId: string;
	task: ReviewTask;
}

const schemaVersion = 1 as const;
const reviewIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clauseIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const decisions = new Set<ReviewDecision>(["pending", "missing", "match", "difference"]);
const maxClauses = 500;
const maxControls = 1000;

function plainObject(value: unknown, field: string): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new AppError("INVALID_INPUT", 400, `${field} 必须是对象`);
	}
	return value as Record<string, unknown>;
}

function keys(value: Record<string, unknown>, allowed: readonly string[], field: string): void {
	const allowedKeys = new Set(allowed);
	const unknown = Object.keys(value).find((key) => !allowedKeys.has(key));
	if (unknown) throw new AppError("INVALID_INPUT", 400, `${field} 包含不支持的内容`);
}

function clauseLabel(index: number): string {
	return `第${index + 1}条款`;
}

function controlLabel(index: number): string {
	return `第${index + 1}项工序控制`;
}

function text(value: unknown, field: string, required: boolean, max: number): string {
	if (value === undefined && !required) return "";
	if (typeof value !== "string") throw new AppError("INVALID_INPUT", 400, `${field} 必须是文本`);
	const result = value.trim();
	if (required && !result) throw new AppError("INVALID_INPUT", 400, `${field} 不能为空`);
	if (Array.from(result).length > max) throw new AppError("INVALID_INPUT", 400, `${field} 超过长度限制`);
	return result;
}

function revision(value: unknown, field: string): number {
	if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 2147483647) {
		throw new AppError("INVALID_INPUT", 400, `${field} 必须是有效版本号`);
	}
	return Number(value);
}

function list(value: unknown, field: string, max: number): unknown[] {
	if (!Array.isArray(value)) throw new AppError("INVALID_INPUT", 400, `${field} 必须是数组`);
	if (value.length > max) throw new AppError("INVALID_INPUT", 400, `${field} 数量超过限制`);
	return value;
}

function parseClause(value: unknown, index: number, stored: boolean): ReviewClause {
	const field = clauseLabel(index);
	const raw = plainObject(value, field);
	keys(raw, ["id", "item", "customer", "reference", "source", "decision", "note"], field);
	if (stored && ["id", "item", "customer", "reference", "source", "decision", "note"].some((key) => !(key in raw))) {
		throw new AppError("REVIEW_RECOVERY_FAILED", 500, `${field} 缺少持久化字段`);
	}
	const id = text(raw.id, `${field}编号`, true, 64);
	if (!clauseIdPattern.test(id)) throw new AppError("INVALID_INPUT", 400, `${field}编号格式不正确`);
	const decision = text(raw.decision, `${field}判定`, false, 20) || "pending";
	if (!decisions.has(decision as ReviewDecision)) {
		throw new AppError("INVALID_INPUT", 400, `${field}判定不受支持`);
	}
	return {
		id,
		item: text(raw.item, `${field}检验项目`, true, 200),
		customer: text(raw.customer, `${field}客户要求`, false, 2000),
		reference: text(raw.reference, `${field}内部对照`, false, 2000),
		source: text(raw.source, `${field}依据来源`, false, 1000),
		decision: decision as ReviewDecision,
		note: text(raw.note, `${field}备注`, false, 3000),
	};
}

function parseControl(value: unknown, index: number, clauseIds: Set<string>, stored: boolean): ReviewControl {
	const field = controlLabel(index);
	const raw = plainObject(value, field);
	keys(raw, ["clauseId", "process", "method", "frequency", "disposition", "limit", "aoi"], field);
	if (
		stored &&
		["clauseId", "process", "method", "frequency", "disposition", "limit", "aoi"].some((key) => !(key in raw))
	) {
		throw new AppError("REVIEW_RECOVERY_FAILED", 500, `${field} 缺少持久化字段`);
	}
	const clauseId = text(raw.clauseId, `${field}关联条款`, true, 64);
	if (!clauseIds.has(clauseId)) {
		throw new AppError("INVALID_INPUT", 400, `${field}关联了不存在的条款`);
	}
	return {
		clauseId,
		process: text(raw.process, `${field}工序`, false, 200),
		method: text(raw.method, `${field}检验方法`, false, 500),
		frequency: text(raw.frequency, `${field}频次`, false, 200),
		disposition: text(raw.disposition, `${field}处置`, false, 500),
		limit: text(raw.limit, `${field}控制限`, false, 500),
		aoi: text(raw.aoi, `${field}AOI设置`, false, 500),
	};
}

function parseTask(value: unknown, stored = false): ReviewTask {
	const raw = plainObject(value, "task");
	keys(
		raw,
		[
			"id",
			"revision",
			"title",
			"part",
			"customerRevision",
			"clauses",
			"controls",
			"updatedAt",
			"documents",
			"suggestions",
		],
		"task",
	);
	const id = text(raw.id, "任务编号", true, 64);
	if (!reviewIdPattern.test(id)) throw new AppError("REVIEW_RECOVERY_FAILED", 500, "规格审查任务编号无效");
	const taskRevision = revision(raw.revision, "任务版本");
	const title = text(raw.title, "评审任务名称", true, 200);
	const part = text(raw.part, "料号", false, 200);
	const customerRevision = text(raw.customerRevision, "客户版本", false, 200);
	const clauses = list(raw.clauses, "评审条款", maxClauses).map((item, index) => parseClause(item, index, stored));
	const clauseIds = new Set(clauses.map((item) => item.id));
	if (clauseIds.size !== clauses.length) throw new AppError("INVALID_INPUT", 400, "条款 ID 不能重复");
	const controls = list(raw.controls, "工序控制清单", maxControls).map((item, index) =>
		parseControl(item, index, clauseIds, stored),
	);
	const updatedAt = text(raw.updatedAt, "更新时间", true, 80);
	if (Number.isNaN(Date.parse(updatedAt))) throw new AppError("REVIEW_RECOVERY_FAILED", 500, "规格审查更新时间无效");
	// 老任务没有资料和机器建议，按空集合恢复。
	const documents = list(raw.documents ?? [], "规格资料", 8).map((value) => {
		const doc = plainObject(value, "规格资料");
		return {
			...(doc.internal === true ? { internal: true } : {}),
			id: requireId(doc.id),
			name: text(doc.name, "文件名", true, 200),
			text: text(doc.text, "资料正文", true, 100000),
		};
	});
	const suggestions = list(raw.suggestions ?? [], "审查建议", maxClauses).map((value) => {
		const row = plainObject(value, "审查建议");
		const clauseId = text(row.clauseId, "关联条款", true, 64);
		const decision = text(row.decision, "建议判定", true, 20) as ReviewDecision;
		if (!clauseIds.has(clauseId) || !decisions.has(decision))
			throw new AppError("INVALID_INPUT", 400, "审查建议与条款不匹配");
		return {
			clauseId,
			decision,
			risk: text(row.risk, "风险", false, 1000),
			action: text(row.action, "建议", false, 1000),
			evidence: text(row.evidence, "对照依据", false, 3000),
		};
	});
	return {
		id,
		revision: taskRevision,
		title,
		part,
		customerRevision,
		clauses,
		controls,
		updatedAt,
		...(documents.length ? { documents } : {}),
		...(suggestions.length ? { suggestions } : {}),
	};
}

function validateOwner(ownerId: string): string {
	if (typeof ownerId !== "string" || !ownerId.trim()) throw new AppError("INVALID_INPUT", 400, "访问身份无效");
	return ownerId;
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export class ReviewStore {
	readonly dataDir: string;

	constructor(dataDir: string) {
		this.dataDir = dataDir;
	}

	private ownerRoot(ownerId: string): string {
		const ownerKey = createHash("sha256").update(validateOwner(ownerId)).digest("hex");
		return join(this.dataDir, "owners", ownerKey, "reviews");
	}

	private path(ownerId: string, id: string): string {
		if (!reviewIdPattern.test(id)) throw new AppError("INVALID_INPUT", 400, "规格审查任务编号无效");
		return join(this.ownerRoot(ownerId), `${id}.json`);
	}

	private read(ownerId: string, id: string): ReviewTask {
		const file = this.path(ownerId, id);
		if (!existsSync(file)) throw new AppError("REVIEW_NOT_FOUND", 404, "规格审查任务不存在");
		try {
			const persisted = plainObject(JSON.parse(readFileSync(file, "utf8")), "持久化任务");
			keys(persisted, ["schemaVersion", "ownerId", "task"], "持久化任务");
			if (persisted.schemaVersion !== schemaVersion || persisted.ownerId !== ownerId) throw new Error("owner");
			const task = parseTask(persisted.task, true);
			if (task.id !== id) throw new Error("id");
			return task;
		} catch (error) {
			if (error instanceof AppError && error.code === "REVIEW_RECOVERY_FAILED") throw error;
			throw new AppError("REVIEW_RECOVERY_FAILED", 500, "规格审查任务无法恢复");
		}
	}

	list(ownerId: string): ReviewTask[] {
		const root = this.ownerRoot(ownerId);
		const initialized = existsSync(root);
		const files = (initialized ? readdirSync(root) : []).filter(
			(file) => file.endsWith(".json") && reviewIdPattern.test(file.slice(0, -5)),
		);
		// 仅首次创建目录时生成样例，用户清空任务后保留空列表。
		if (!initialized) {
			return reviewExamples.map((example) => {
				const task = parseTask({ ...example, id: randomUUID(), revision: 1, updatedAt: new Date().toISOString() });
				atomicJson(this.path(ownerId, task.id), { schemaVersion, ownerId, task } satisfies PersistedReview);
				return task;
			});
		}
		return files
			.map((file) => this.read(ownerId, file.slice(0, -5)))
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
			.map(clone);
	}

	remove(ownerId: string, id: string, expected: unknown): void {
		// 删除前核对归属和版本，避免误删其他窗口刚保存的内容。
		const current = this.getVersion(ownerId, id, expected);
		unlinkSync(this.path(ownerId, current.id));
	}

	create(ownerId: string, input: unknown): ReviewTask {
		validateOwner(ownerId);
		const raw = plainObject(input, "review");
		keys(raw, ["title", "part", "customerRevision"], "评审任务");
		const task: ReviewTask = {
			id: randomUUID(),
			revision: 1,
			title: text(raw.title, "评审任务名称", true, 200),
			part: text(raw.part, "料号", false, 200),
			customerRevision: text(raw.customerRevision, "客户版本", false, 200),
			clauses: [],
			controls: [],
			updatedAt: new Date().toISOString(),
		};
		atomicJson(this.path(ownerId, task.id), { schemaVersion, ownerId, task } as PersistedReview);
		return clone(task);
	}

	// 解析和推理期间允许人工保存，写回结果前重新检查版本。
	getVersion(ownerId: string, id: string, expected: unknown): ReviewTask {
		const current = this.read(ownerId, requireId(id));
		if (revision(expected, "任务版本") !== current.revision)
			throw new AppError("REVIEW_CONFLICT", 409, "任务已更新，请刷新后重试");
		return current;
	}
	saveAnalysis(ownerId: string, task: ReviewTask): ReviewTask {
		this.getVersion(ownerId, task.id, task.revision);
		const next = parseTask({ ...task, revision: task.revision + 1, updatedAt: new Date().toISOString() });
		atomicJson(this.path(ownerId, task.id), { schemaVersion, ownerId, task: next } satisfies PersistedReview);
		return next;
	}
	update(ownerId: string, id: string, input: unknown): ReviewTask {
		validateOwner(ownerId);
		const current = this.read(ownerId, requireId(id));
		const raw = plainObject(input, "review");
		keys(
			raw,
			["id", "revision", "title", "part", "customerRevision", "clauses", "controls", "updatedAt"],
			"评审任务",
		);
		const expectedRevision = revision(raw.revision, "任务版本");
		if (expectedRevision !== current.revision) {
			throw new AppError("REVIEW_CONFLICT", 409, "规格审查任务已被更新，请重新载入后再保存");
		}
		if (raw.id !== undefined && raw.id !== current.id) throw new AppError("INVALID_INPUT", 400, "任务编号不能修改");
		if (raw.updatedAt !== undefined && raw.updatedAt !== current.updatedAt)
			throw new AppError("INVALID_INPUT", 400, "任务更新时间不能修改");
		const clauses = list(raw.clauses, "评审条款", maxClauses).map((item, index) => parseClause(item, index, false));
		const clauseIds = new Set(clauses.map((item) => item.id));
		if (clauseIds.size !== clauses.length) throw new AppError("INVALID_INPUT", 400, "条款 ID 不能重复");
		const controls = list(raw.controls, "工序控制清单", maxControls).map((item, index) =>
			parseControl(item, index, clauseIds, false),
		);
		// 料号、版次或对照内容改变时旧建议失效，人工判定和备注独立保存。
		const suggestions = current.suggestions?.filter((s) => {
			const old = current.clauses.find((c) => c.id === s.clauseId);
			const edited = clauses.find((c) => c.id === s.clauseId);
			return (
				old &&
				edited &&
				current.part === (raw.part ?? "") &&
				current.customerRevision === (raw.customerRevision ?? "") &&
				old.customer === edited.customer &&
				old.reference === edited.reference &&
				old.item === edited.item &&
				old.source === edited.source
			);
		});
		const next: ReviewTask = {
			...(current.documents ? { documents: current.documents } : {}),
			...(suggestions?.length ? { suggestions } : {}),
			id: current.id,
			revision: current.revision + 1,
			title: text(raw.title, "评审任务名称", true, 200),
			part: text(raw.part, "料号", false, 200),
			customerRevision: text(raw.customerRevision, "客户版本", false, 200),
			clauses,
			controls,
			updatedAt: new Date().toISOString(),
		};
		atomicJson(this.path(ownerId, current.id), { schemaVersion, ownerId, task: next } as PersistedReview);
		return clone(next);
	}
}
