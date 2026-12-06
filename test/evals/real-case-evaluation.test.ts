import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { comparePcbResults } from "./compare.ts";
import { evaluatePcbResults, parseEvaluationResults } from "./score.ts";
import type { EvaluationActualResult, PcbEvaluationCase } from "./types.ts";

async function readJson(name: string): Promise<unknown> {
	return JSON.parse(await readFile(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));
}

function asCases(value: unknown): PcbEvaluationCase[] {
	if (!Array.isArray(value)) throw new Error("Expected an evaluation case array.");
	return value as PcbEvaluationCase[];
}

async function loadCases(): Promise<PcbEvaluationCase[]> {
	return asCases(await readJson("pcb-real-case-evaluation.json"));
}

async function loadResults(name: string): Promise<EvaluationActualResult[]> {
	return parseEvaluationResults(await readJson(name));
}

test("real-case fixtures are redacted and remain provisional", async () => {
	const cases = await loadCases();
	assert.equal(cases.length, 3);
	assert.ok(cases.every((item) => item.category === "real_case"));
	assert.ok(cases.every((item) => item.reviewStatus === "provisional_expert_review"));
	assert.ok(cases.every((item) => item.sourceKind === "enterprise_case_derived"));
	assert.ok(cases.every((item) => item.redactionNote.includes("已全部替换为脱敏术语")));
});

test("the after fixture carries batch scope and answer evidence into the existing scorer", async () => {
	const cases = await loadCases();
	const results = await loadResults("pcb-real-case-results.after.json");
	const route = results.find((item) => item.caseId === "real-case-routing-batch-scope");
	assert.equal(route?.retrieval?.hits?.[0]?.scope, "current-case-current-batch");
	assert.deepEqual(route?.answer?.evidenceIds, ["ev_real_route_current"]);

	const report = evaluatePcbResults(cases, results, "2026-12-06T00:00:00.000Z", { sample: true });
	assert.equal(report.passedCases, 3);
	assert.deepEqual(report.retrievalHitRate, { hits: 3, eligible: 3, rate: 1 });
	assert.deepEqual(report.decisionAccuracy, { correct: 3, eligible: 3, rate: 1 });
	assert.deepEqual(report.closureCompletionRate, { completed: 2, eligible: 2, rate: 1 });
	assert.equal(report.baseline.sample, true);
});

test("the before fixture catches wrong defect, wrong batch, and premature closure", async () => {
	const cases = await loadCases();
	const results = await loadResults("pcb-real-case-results.before.json");
	const report = evaluatePcbResults(cases, results, "2026-12-06T00:00:00.000Z", { sample: true });
	assert.equal(report.passedCases, 0);

	const wrongBatch = report.cases.find((item) => item.caseId === "real-case-routing-batch-scope");
	assert.equal(wrongBatch?.retrieval.dimensions.target?.passed, false);
	assert.equal(wrongBatch?.retrieval.dimensions.scope?.passed, false);
	assert.equal(wrongBatch?.final.dimensions.evidence?.passed, false);

	const wrongDefect = report.cases.find((item) => item.caseId === "real-case-mask-energy-defect");
	assert.equal(wrongDefect?.final.dimensions.conclusion.passed, false);

	const premature = report.cases.find((item) => item.caseId === "real-case-mask-relative-only");
	assert.equal(premature?.final.dimensions.refusal?.passed, false);
	assert.equal(premature?.final.dimensions.evidence?.passed, false);
	assert.equal(premature?.final.dimensions.conclusionType?.passed, false);
});

test("compare command reports provisional before-and-after changes by dimension", async () => {
	const cases = await loadCases();
	const before = await loadResults("pcb-real-case-results.before.json");
	const after = await loadResults("pcb-real-case-results.after.json");
	const comparison = comparePcbResults(cases, before, after, "2026-12-06T00:00:00.000Z", { sample: true });

	assert.equal(comparison.reviewStatus, "provisional_expert_review");
	assert.equal(comparison.before.passedCases, 0);
	assert.equal(comparison.after.passedCases, 3);
	assert.equal(comparison.delta.passedCases, 3);
	assert.equal(comparison.before.retrievalMatchRate.rate, 2 / 3);
	assert.equal(comparison.after.retrievalMatchRate.rate, 1);
	assert.ok(Math.abs((comparison.delta.retrievalMatchRate.delta ?? 0) - 1 / 3) < 1e-9);
	assert.equal(comparison.delta.decisionAccuracy.after, 1);
	assert.ok(comparison.cases[0]?.changedDimensions.includes("retrieval.scope"));
	assert.ok(comparison.cases[1]?.changedDimensions.includes("final.conclusion"));
	assert.ok(comparison.cases[2]?.changedDimensions.includes("final.evidence"));
});
