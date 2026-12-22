import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentService } from "../../app/agent/agent-service.ts";
import { analyzeReview, askReview, reviewScope } from "../../app/reviews/agent.ts";
import { ReviewStore, type ReviewTask } from "../../app/reviews/store.ts";

// 只模拟模型返回，条款合并、证据核对和存储均走真实实现。
const row = {
	item: "线宽",
	customer: "线宽 ≥0.122 mm",
	reference: "下限 0.120 mm",
	citation: "[E:ev_mi]",
	decision: "difference",
	risk: "下限偏低",
	action: "复核",
	control: { process: "外层", limit: "≥0.122 mm" },
};
function model(reply: string) {
	let deleted = 0;
	const service = {
		create: () => ({ sessionId: "review" }),
		submit: () => {
			assert.equal(reviewScope.getStore(), true);
			return {
				done: Promise.resolve({
					status: "succeeded",
					reply,
					sources: [
						{ sourceType: "knowledge_base", title: "制造指示", text: "外层下限 0.120 mm", evidenceId: "ev_mi" },
					],
				}),
			};
		},
		delete: async () => {
			deleted++;
		},
	} as unknown as AgentService;
	return { service, deleted: () => deleted };
}
function sample(): ReviewTask {
	return {
		id: "9d05d3d6-6adb-4d67-868a-da16ad38200d",
		title: "线宽",
		part: "DEMO",
		customerRevision: "A1",
		revision: 1,
		updatedAt: new Date().toISOString(),
		documents: [{ id: "35018984-b147-4625-afb1-7b6fe031aa6c", name: "规格.txt", text: row.customer }],
		clauses: [],
		controls: [],
	};
}
test("审查核对原文，保留人工判定、工序和备注，重审不重复", async () => {
	const fake = model(JSON.stringify({ rows: [row] }));
	const task = await analyzeReview(fake.service, "a", sample());
	assert.equal(task.suggestions?.[0].decision, "difference");
	assert.equal(task.clauses[0].decision, "pending");
	assert.equal(task.controls.length, 1);
	task.clauses[0].note = "复测中";
	task.clauses[0].decision = "match";
	task.controls[0].limit = "人工控制限";
	const updated = await analyzeReview(fake.service, "a", task);
	assert.deepEqual(updated.clauses, task.clauses);
	assert.deepEqual(updated.controls, task.controls);
	assert.equal(updated.suggestions?.length, 1);
	assert.equal(reviewScope.getStore(), undefined);
});
test("引用无法回查时不生成判定或工序，伪造客户原文时不写回", async () => {
	const task = await analyzeReview(
		model(JSON.stringify({ rows: [{ ...row, reference: "不存在的对照" }] })).service,
		"a",
		sample(),
	);
	assert.equal(task.suggestions?.[0].decision, "missing");
	assert.equal(task.controls.length, 0);
	const fake = model(JSON.stringify({ rows: [{ ...row, customer: "不存在" }] }));
	await assert.rejects(analyzeReview(fake.service, "a", sample()), /原文/);
	assert.equal(fake.deleted(), 1);
});
test("追问以可读来源替代引用标记", async () => {
	const fake = model("需复核 [E:ev_mi]");
	assert.deepEqual(await askReview(fake.service, "a", sample(), "差距？"), { answer: "需复核 （制造指示）" });
	assert.equal(fake.deleted(), 1);
});
test("并发写入、跨用户访问均拒绝，人工修改原文后旧建议失效", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "review-test-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const store = new ReviewStore(root);
	const task = store.create("a", { title: "任务" });
	task.documents = sample().documents;
	const result = await analyzeReview(model(JSON.stringify({ rows: [row] })).service, "a", task);
	const saved = store.saveAnalysis("a", result);
	assert.throws(() => store.saveAnalysis("a", result), /刷新/);
	assert.throws(() => store.getVersion("b", saved.id, saved.revision), /不存在/);
	const { title, part, customerRevision, revision, clauses, controls } = saved;
	clauses[0].customer = "新要求";
	const manual = store.update("a", saved.id, { title, part, customerRevision, revision, clauses, controls });
	assert.equal(manual.suggestions, undefined);
	assert.deepEqual(manual.documents, task.documents);
});

test("内部资料只作为对照，图纸识别必须由人工核实", async () => {
	const task = sample();
	task.documents?.push({
		id: "7e803a29-7541-472f-b5e7-cdd2cbfc7b9a",
		name: "工厂标准.txt",
		text: row.reference,
		internal: true,
	});
	const fake = model(JSON.stringify({ rows: [{ ...row, citation: "" }] }));
	const result = await analyzeReview(fake.service, "a", task);
	assert.equal(fake.deleted(), 1);
	assert.equal(result.clauses.length, 1);
	assert.match(result.suggestions?.[0].evidence ?? "", /工厂标准/);
	if (task.documents) task.documents[0].name = "图纸.png";
	const drawing = await analyzeReview(fake.service, "a", task);
	assert.equal(drawing.suggestions?.[0].decision, "pending");
	assert.equal(drawing.controls.length, 0);
});
