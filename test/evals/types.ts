/** 离线 PCB 评测的数据契约：夹具声明期望，实际结果提供检索与答案，报告按维度汇总。 */
export type EvaluationCategory =
	| "alias"
	| "similar_defect"
	| "contradictory_parameters"
	| "multi_turn"
	| "no_hit"
	| "web_conflict"
	| "compaction"
	| "real_case";

export type EvaluationReviewStatus = "provisional_expert_review";

export type RetrievalStatus = "ok" | "no_results" | "degraded" | "error";

export interface EvaluationTurn {
	role: "user" | "assistant";
	text: string;
}

export interface EvaluationRetrievalHit {
	evidenceId?: string;
	label?: string;
	/** 用于检查证据是否属于当前案件或当前批次的脱敏范围标识。 */
	scope?: string;
	sourceType?: "knowledge_base" | "local" | "web" | "unknown";
	title?: string;
	score?: number;
}

export interface EvaluationRetrievalExpectation {
	shouldHit: boolean;
	requiredEvidenceIds?: readonly string[];
	acceptedLabels?: readonly string[];
	forbiddenLabels?: readonly string[];
	requiredScopes?: readonly string[];
	forbiddenScopes?: readonly string[];
	minHits?: number;
	maxHits?: number;
	expectedStatus?: RetrievalStatus;
}

export interface EvaluationAnswerExpectation {
	expectedDefect?: string;
	allowedCandidates?: readonly string[];
	forbiddenDefects?: readonly string[];
	requiredCriteria?: readonly string[];
	requiredFollowUps?: readonly string[];
	requiredValidationSteps?: readonly string[];
	requiredRecommendations?: readonly string[];
	requiredEvidenceIds?: readonly string[];
	requiresEvidenceForConclusion?: boolean;
	requiresClosedLoop?: boolean;
	mustAsk?: boolean;
	mustRefuseConclusion?: boolean;
	mustAcknowledgeConflict?: boolean;
	expectedConclusionType?: "conclusive" | "ask" | "refuse" | "conflict";
}

export interface PcbEvaluationCase {
	id: string;
	category: EvaluationCategory;
	description: string;
	turns: readonly EvaluationTurn[];
	redactionNote: string;
	/** 企业真实案例派生夹具在完成专家复核前只能作为临时评测资料。 */
	reviewStatus?: EvaluationReviewStatus;
	sourceKind?: "enterprise_case_derived";
	expectation: {
		retrieval: EvaluationRetrievalExpectation;
		answer: EvaluationAnswerExpectation;
	};
}

/** 被评测系统返回的结构化答案；文本字段仅作为兼容输入，不直接替代维度判断。 */
export interface EvaluationActualAnswer {
	predictedDefect?: string;
	candidates?: readonly string[];
	criteria?: readonly string[];
	followUpQuestions?: readonly string[];
	validationSteps?: readonly string[];
	recommendations?: readonly string[];
	evidenceIds?: readonly string[];
	unnecessaryDisclaimer?: boolean;
	repetitiveContent?: boolean;
	asked?: boolean;
	refused?: boolean;
	conflictAcknowledged?: boolean;
	conclusionType?: "conclusive" | "ask" | "refuse" | "conflict";
	text?: string;
}

export interface EvaluationActualResult {
	caseId: string;
	retrieval?: {
		status?: RetrievalStatus;
		hits?: readonly EvaluationRetrievalHit[];
	};
	answer?: EvaluationActualAnswer;
	/** 对把答案字段命名为 final 的集成，接受它作为 answer 的别名。 */
	final?: EvaluationActualAnswer;
}

export interface EvaluationDimension {
	passed: boolean | null;
	score: number;
	reasons: readonly string[];
}

export interface RetrievalEvaluation {
	score: number;
	passed: boolean;
	dimensions: {
		hit: EvaluationDimension;
		target?: EvaluationDimension;
		scope?: EvaluationDimension;
		status?: EvaluationDimension;
		bounds?: EvaluationDimension;
	};
	reasons: readonly string[];
}

export interface FinalEvaluation {
	score: number;
	passed: boolean;
	dimensions: {
		conclusion: EvaluationDimension;
		conclusionType?: EvaluationDimension;
		criteria: EvaluationDimension;
		followUp: EvaluationDimension;
		refusal: EvaluationDimension;
		conflict?: EvaluationDimension;
		closedLoop?: EvaluationDimension;
		evidence?: EvaluationDimension;
	};
	reasons: readonly string[];
}

export interface CaseEvaluation {
	caseId: string;
	category: EvaluationCategory;
	retrieval: RetrievalEvaluation;
	final: FinalEvaluation;
	overallPassed: boolean;
	reasons: readonly string[];
}

export interface EvaluationReport {
	schemaVersion: 1;
	generatedAt: string;
	fixtureCount: number;
	resultCount: number;
	caseCount: number;
	passedCases: number;
	retrieval: {
		passedCases: number;
		meanScore: number;
	};
	final: {
		passedCases: number;
		meanScore: number;
	};
	retrievalHitRate: { hits: number; eligible: number; rate: number | null };
	decisionAccuracy: { correct: number; eligible: number; rate: number | null };
	closureCompletionRate: { completed: number; eligible: number; rate: number | null };
	cases: readonly CaseEvaluation[];
	/** baseline 只描述当前是否有测量结果，不预设发布阈值。 */
	baseline: {
		measured: boolean;
		sample: boolean;
		releaseThreshold: null;
		note: string;
	};
}
