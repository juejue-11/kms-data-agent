// HTTP、SSE 与业务服务共用的协议；仅投影 Pi 结果，不维护第二份消息历史。
export type RequestStatus = "accepted" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
export type RequestCapability = "standard_comparison";
export type StandardComparisonStatus = "difference" | "match" | "missing" | "not_comparable";
export interface StandardComparisonRow {
	item: string;
	customer: string;
	reference?: string;
	referenceLabel?: string;
	status: StandardComparisonStatus;
	difference?: string;
	evidenceIds: string[];
}
export interface StandardComparison {
	rows: StandardComparisonRow[];
	missing: string[];
}
export function isRequestCapability(value: unknown): value is RequestCapability {
	return value === "standard_comparison";
}
/** 仅返回工具实际取得的定位信息，缺失的页码和链接不补造。 */
export interface Source {
	evidenceId: string;
	sourceType: "knowledge_base" | "local" | "web" | "case" | "case_record";
	title: string;
	text?: string;
	location?: string;
	documentId?: string;
	chunkId?: string;
	page?: number;
	url?: string;
	caseEvidenceId?: string;
	caseSourceKind?: "original" | "measure" | "extracted";
	businessTime?: string;
}
// 工序字典由会话列表下发，服务端受理时按同一字典校验。
export const processes = [
	"开料",
	"内层图形",
	"压合",
	"钻孔",
	"沉铜与板电",
	"外层图形",
	"阻焊",
	"表面处理",
	"成型",
	"电测",
	"终检",
] as const;
export type ProcessName = (typeof processes)[number];
export function isProcess(value: unknown): value is ProcessName {
	return processes.some((name) => name === value);
}
export interface KnowledgeSummary {
	status: "not_run" | "searching" | "matched" | "empty" | "partial" | "failed" | "interrupted";
	attempts: number;
	hits: number;
	failures: number;
	sourceIds: string[];
	warningCodes: string[];
}
export interface RequestResult {
	process?: ProcessName;
	knowledge?: KnowledgeSummary;
	citedKnowledgeIds?: string[];
	sessionId: string;
	requestId: string;
	status: RequestStatus;
	reply: string;
	capability?: RequestCapability;
	standardComparison?: StandardComparison;
	/** 已引用的资料；未标注引用（not_applicable）时为本轮实际检索到的资料。 */
	sources: Source[];
	citationValidation: { status: "valid" | "invalid" | "not_applicable"; invalidIds: string[] };
	errorCode?: string;
	model?: string;
	usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number; cost: number };
	elapsedMs?: number;
}
/** sequence 在单次请求内递增，客户端据此过滤重复或过期增量。 */
export interface BusinessEvent {
	sessionId: string;
	requestId: string;
	sequence: number;
	type: string;
	payload: unknown;
}
/** 稳定业务错误码与 HTTP 状态分开保存，客户端无需解析错误文案。 */
export class AppError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status: number, message = code) {
		super(message);
		this.code = code;
		this.status = status;
	}
}
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function requireId(value: unknown): string {
	// 对外只接受业务 UUID，不把客户端参数作为任意历史文件路径。
	if (typeof value !== "string" || !uuidPattern.test(value)) throw new AppError("INVALID_INPUT", 400);
	return value;
}
export function isTerminal(status: RequestStatus): boolean {
	// 受理和运行均非终态；不能仅凭一次模型 agent_end 判定业务请求完成。
	return status !== "accepted" && status !== "running";
}
