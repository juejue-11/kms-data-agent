import type { Source } from "../contracts/protocol.ts";

// 案件对象在工作台、分析、证据链和报告中共享，防止页面各自维护副本。
export type CaseSeverity = "critical" | "major" | "minor";
export type CaseStage = "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7" | "D8";
export type HypothesisCategory = "occurrence" | "escape";
export type HypothesisStatus = "pending" | "supported" | "confirmed" | "rejected";
export type ActionStatus = "todo" | "doing" | "verify" | "done";

export interface CaseEvidence {
	id: string;
	title: string;
	kind: string;
	source: string;
	location: string;
	date: string;
	excerpt: string;
	attachmentId?: string;
	status?: "pending" | "confirmed" | "rejected";
	[key: string]: unknown;
}

export interface CaseHypothesis {
	id: string;
	title: string;
	category: HypothesisCategory;
	rationale: string;
	check: string;
	status: HypothesisStatus;
	supportIds: string[];
	counterIds: string[];
	createdAt?: string;
	sourceSessionId?: string;
	sourceRequestId?: string;
	sourceCaseId?: string;
	sourceEvidenceIds?: string[];
	[key: string]: unknown;
}

export interface CaseAction {
	id: string;
	title: string;
	owner: string;
	due: string;
	status: ActionStatus;
	acceptance: string;
	[key: string]: unknown;
}

export interface ReportImage {
	attachmentId: string;
	page: number;
	name: string;
	caption: string;
}

export interface CaseReportSection {
	images?: ReportImage[];
	title: string;
	text: string;
}

export interface CaseReportSource {
	id: string;
	title: string;
	source: string;
	location: string;
}

export interface CaseReportExport {
	id: string;
	format: "pdf" | "pptx";
	createdAt: string;
	byteLength: number;
	fileName: string;
}

export interface CaseReport {
	reportType?: "initial" | "analysis" | "8d";
	id: string;
	title: string;
	createdAt: string;
	sections: CaseReportSection[];
	sources: CaseReportSource[];
	internalNotes?: string[];
	exports?: CaseReportExport[];
	caseSnapshot?: Record<string, unknown>;
	[key: string]: unknown;
}

export interface CaseActivity {
	text: string;
	at: string;
}

export interface CaseAttachmentRecord {
	line: number;
	text: string;
	timestamp?: string;
	fields?: Record<string, string>;
}

export interface CaseAttachment {
	id: string;
	name: string;
	type: string;
	byteLength: number;
	excerpt: string;
	location: string;
	records?: CaseAttachmentRecord[];
	fields?: Record<string, string>;
	parseStatus?: "unsupported" | "parsed";
	parseNote?: string;
	[key: string]: unknown;
}

export interface CaseClosure {
	status: "open" | "conditional" | "closed";
	validation?: boolean;
	prevention?: boolean;
	reportIssued?: boolean;
	confirmedBy?: string;
	confirmedAt?: string;
	note?: string;
	[key: string]: unknown;
}

export interface ComplaintCase {
	id: string;
	number: string;
	title: string;
	customer: string;
	part: string;
	customerPart?: string;
	batch?: string;
	productionDate?: string;
	productionDateStatus?: "confirmed" | "needs-review";
	description: string;
	spec: string;
	measured: string;
	quantity?: number;
	quantityTotal?: number;
	// 原始报告记录的不良率；口径可能与数量比不一致，展示时优先采用报告值。
	defectRate?: string;
	owner: string;
	severity: CaseSeverity;
	stage: CaseStage;
	createdAt: string;
	updatedAt: string;
	evidence: CaseEvidence[];
	hypotheses: CaseHypothesis[];
	actions: CaseAction[];
	reports: CaseReport[];
	activity: CaseActivity[];
	stageNotes: Record<string, string>;
	attachments: CaseAttachment[];
	knowledgeCandidates?: CaseKnowledgeCandidate[];
	closure?: CaseClosure;
	// 真实案件种子内容修订号；只用于补齐种子资料，不存在该字段的案件视为用户自建。
	seedRevision?: number;
	[key: string]: unknown;
}

export interface CaseKnowledgeCandidate {
	id: string;
	title: string;
	content: string;
	scope: string;
	evidenceIds: string[];
	status: "pending" | "published" | "returned";
	createdAt: string;
	reviewNote?: string;
}

export interface CaseCreateInput {
	title?: unknown;
	number?: unknown;
	customer?: unknown;
	part?: unknown;
	customerPart?: unknown;
	batch?: unknown;
	productionDate?: unknown;
	productionDateStatus?: unknown;
	description?: unknown;
	spec?: unknown;
	measured?: unknown;
	quantity?: unknown;
	quantityTotal?: unknown;
	owner?: unknown;
	severity?: unknown;
	stage?: unknown;
}

export interface CasePatchInput extends Partial<CaseCreateInput> {
	updatedAt?: unknown;
	evidence?: unknown;
	hypotheses?: unknown;
	actions?: unknown;
	reports?: unknown;
	activity?: unknown;
	stageNotes?: unknown;
	attachments?: unknown;
	closure?: unknown;
	knowledgeCandidates?: unknown;
}

export interface AttachmentInput {
	name?: unknown;
	type?: unknown;
	base64?: unknown;
}

export interface CaseAnalysis {
	hypotheses: CaseHypothesis[];
	missingEvidence: string[];
	confidence: "low" | "medium" | "high";
	citations: Source[];
}
