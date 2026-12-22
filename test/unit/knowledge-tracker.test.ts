import assert from "node:assert/strict";
import { test } from "node:test";
import { endKnowledge, KnowledgeTracker } from "../../app/agent/knowledge-tracker.ts";

test("检索汇总按唯一资料统计，保留失败与降级状态", () => {
	const tracker = new KnowledgeTracker();
	assert.equal(tracker.snapshot().status, "not_run");
	tracker.observe("tool_started", { toolName: "search_knowledge_base", toolCallId: "a" });
	tracker.observe("tool_completed", {
		toolName: "search_knowledge_base",
		toolCallId: "a",
		status: "ok",
		sourceIds: ["d1", "d2"],
	});
	tracker.observe("tool_started", { toolName: "search_knowledge_base", toolCallId: "b" });
	const current = tracker.observe("tool_completed", {
		toolName: "search_knowledge_base",
		toolCallId: "b",
		status: "degraded",
		sourceIds: ["d2", "d3"],
		warningCode: "RAG_UNAVAILABLE",
	});
	assert.ok(current);
	assert.deepEqual(current, {
		status: "partial",
		attempts: 2,
		hits: 3,
		failures: 0,
		sourceIds: ["d1", "d2", "d3"],
		warningCodes: ["RAG_UNAVAILABLE"],
	});
	assert.equal(endKnowledge({ ...current, status: "searching" })?.status, "interrupted");
});
test("检索失败不混同正常无命中", () => {
	const tracker = new KnowledgeTracker();
	tracker.observe("tool_started", { toolName: "search_knowledge_base", toolCallId: "x" });
	assert.equal(
		tracker.observe("tool_completed", { toolName: "search_knowledge_base", toolCallId: "x", isError: true })?.status,
		"failed",
	);
});

test("并行检索等全部调用结束后才显示无命中，重复事件不重复计数", () => {
	const tracker = new KnowledgeTracker();
	const call = (toolCallId: string) => ({ toolName: "search_knowledge_base", toolCallId, status: "no_results" });
	tracker.observe("tool_started", call("a"));
	tracker.observe("tool_started", call("b"));
	assert.equal(tracker.observe("tool_completed", call("b"))?.status, "searching");
	assert.equal(tracker.observe("tool_completed", call("b")), undefined);
	assert.equal(tracker.observe("tool_completed", call("a"))?.status, "empty");
	assert.equal(tracker.snapshot().attempts, 2);
});
