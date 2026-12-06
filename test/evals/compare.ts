/** 比较同一组脱敏真实案例夹具的改造前后结果，输出可复核的指标和逐案变化。 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluatePcbResults, parseEvaluationResults } from "./score.ts";
import type {
	CaseEvaluation,
	EvaluationActualResult,
	EvaluationDimension,
	EvaluationReport,
	EvaluationReviewStatus,
	PcbEvaluationCase,
} from "./types.ts";

export interface EvaluationMetricComparison {
	before: number | null;
	after: number | null;
	delta: number | null;
}

export interface EvaluationComparison {
	suite: "pcb-real-case";
	reviewStatus?: EvaluationReviewStatus;
	before: EvaluationReportSummary;
	after: EvaluationReportSummary;
	delta: {
		passedCases: number;
		retrievalHitRate: EvaluationMetricComparison;
		retrievalMatchRate: EvaluationMetricComparison;
		decisionAccuracy: EvaluationMetricComparison;
		closureCompletionRate: EvaluationMetricComparison;
	};
	cases: readonly EvaluationCaseChange[];
}

export interface EvaluationReportSummary {
	fixtureCount: number;
	resultCount: number;
	passedCases: number;
	retrievalHitRate: EvaluationReport["retrievalHitRate"];
	retrievalMatchRate: { matches: number; eligible: number; rate: number | null };
	decisionAccuracy: EvaluationReport["decisionAccuracy"];
	closureCompletionRate: EvaluationReport["closureCompletionRate"];
	baseline: EvaluationReport["baseline"];
}

export interface EvaluationCaseChange {
	caseId: string;
	beforePassed: boolean;
	afterPassed: boolean;
	changedDimensions: readonly string[];
}

function retrievalMatchRate(
	fixtures: readonly PcbEvaluationCase[],
	report: EvaluationReport,
): { matches: number; eligible: number; rate: number | null } {
	const eligible = fixtures.filter((fixture) => fixture.expectation.retrieval.shouldHit);
	const byId = new Map(report.cases.map((item) => [item.caseId, item]));
	const matches = eligible.filter((fixture) => byId.get(fixture.id)?.retrieval.passed === true).length;
	return { matches, eligible: eligible.length, rate: eligible.length ? matches / eligible.length : null };
}

function summarize(report: EvaluationReport, fixtures: readonly PcbEvaluationCase[]): EvaluationReportSummary {
	return {
		fixtureCount: report.fixtureCount,
		resultCount: report.resultCount,
		passedCases: report.passedCases,
		retrievalHitRate: report.retrievalHitRate,
		retrievalMatchRate: retrievalMatchRate(fixtures, report),
		decisionAccuracy: report.decisionAccuracy,
		closureCompletionRate: report.closureCompletionRate,
		baseline: report.baseline,
	};
}

function compareMetric(before: number | null, after: number | null): EvaluationMetricComparison {
	return { before, after, delta: before === null || after === null ? null : after - before };
}

function dimensionChanges(before: CaseEvaluation | undefined, after: CaseEvaluation | undefined): string[] {
	const changes: string[] = [];
	const groups: readonly [
		string,
		Record<string, EvaluationDimension | undefined> | undefined,
		Record<string, EvaluationDimension | undefined> | undefined,
	][] = [
		["retrieval", before?.retrieval.dimensions, after?.retrieval.dimensions],
		["final", before?.final.dimensions, after?.final.dimensions],
	];
	for (const [group, beforeDimensions, afterDimensions] of groups) {
		const names = new Set([...Object.keys(beforeDimensions ?? {}), ...Object.keys(afterDimensions ?? {})]);
		for (const name of names) {
			const beforeDimension = beforeDimensions?.[name];
			const afterDimension = afterDimensions?.[name];
			if (beforeDimension?.passed !== afterDimension?.passed || beforeDimension?.score !== afterDimension?.score) {
				changes.push(`${group}.${name}`);
			}
		}
	}
	return changes;
}

export function comparePcbResults(
	fixtures: readonly PcbEvaluationCase[],
	beforeResults: readonly EvaluationActualResult[],
	afterResults: readonly EvaluationActualResult[],
	generatedAt = new Date().toISOString(),
	options: { sample?: boolean } = {},
): EvaluationComparison {
	const beforeReport = evaluatePcbResults(fixtures, beforeResults, generatedAt, { sample: options.sample });
	const afterReport = evaluatePcbResults(fixtures, afterResults, generatedAt, { sample: options.sample });
	const beforeById = new Map(beforeReport.cases.map((item) => [item.caseId, item]));
	const afterById = new Map(afterReport.cases.map((item) => [item.caseId, item]));
	const reviewStatuses = new Set(fixtures.map((fixture) => fixture.reviewStatus).filter(Boolean));
	const reviewStatus = reviewStatuses.size === 1 ? [...reviewStatuses][0] : undefined;

	return {
		suite: "pcb-real-case",
		...(reviewStatus ? { reviewStatus } : {}),
		before: summarize(beforeReport, fixtures),
		after: summarize(afterReport, fixtures),
		delta: {
			passedCases: afterReport.passedCases - beforeReport.passedCases,
			retrievalHitRate: compareMetric(beforeReport.retrievalHitRate.rate, afterReport.retrievalHitRate.rate),
			retrievalMatchRate: compareMetric(
				retrievalMatchRate(fixtures, beforeReport).rate,
				retrievalMatchRate(fixtures, afterReport).rate,
			),
			decisionAccuracy: compareMetric(beforeReport.decisionAccuracy.rate, afterReport.decisionAccuracy.rate),
			closureCompletionRate: compareMetric(
				beforeReport.closureCompletionRate.rate,
				afterReport.closureCompletionRate.rate,
			),
		},
		cases: fixtures.map((fixture) => ({
			caseId: fixture.id,
			beforePassed: beforeById.get(fixture.id)?.overallPassed ?? false,
			afterPassed: afterById.get(fixture.id)?.overallPassed ?? false,
			changedDimensions: dimensionChanges(beforeById.get(fixture.id), afterById.get(fixture.id)),
		})),
	};
}

function argument(args: readonly string[], name: string): string | undefined {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
}

function isSampleInput(input: unknown): boolean {
	return Boolean(
		input && typeof input === "object" && !Array.isArray(input) && (input as { sample?: unknown }).sample === true,
	);
}

function isCase(value: unknown): value is PcbEvaluationCase {
	if (!value || typeof value !== "object") return false;
	const item = value as Record<string, unknown>;
	return typeof item.id === "string" && typeof item.category === "string" && Boolean(item.expectation);
}

async function readJson(path: string): Promise<unknown> {
	return JSON.parse(await readFile(path, "utf8"));
}

async function runCli(): Promise<void> {
	const args = process.argv.slice(2);
	const fixturePath =
		argument(args, "--cases") ??
		resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pcb-real-case-evaluation.json");
	const beforePath =
		argument(args, "--before") ??
		resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pcb-real-case-results.before.json");
	const afterPath =
		argument(args, "--after") ??
		resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/pcb-real-case-results.after.json");
	const fixtureInput = await readJson(fixturePath);
	if (!Array.isArray(fixtureInput)) throw new Error("Evaluation cases must be a JSON array.");
	const fixtures = fixtureInput.filter(isCase);
	if (fixtures.length !== fixtureInput.length) throw new Error("Evaluation cases contain an invalid fixture.");
	const beforeInput = await readJson(beforePath);
	const afterInput = await readJson(afterPath);
	const comparison = comparePcbResults(
		fixtures,
		parseEvaluationResults(beforeInput),
		parseEvaluationResults(afterInput),
		undefined,
		{ sample: isSampleInput(beforeInput) || isSampleInput(afterInput) },
	);
	const compact = args.includes("--compact");
	console.log(JSON.stringify(comparison, null, compact ? 0 : 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await runCli();
}
