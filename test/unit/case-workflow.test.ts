import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CaseStore } from "../../app/cases/case-store.ts";
import { isClosed, needsVerification, phaseIndex, progressLabel } from "../../web-ui/cases/js/workflow.js";

// 兼容原始阶段；验证与结案必须分别以真实检查项为准。
test("四阶段保留旧案映射，结案和重开同步更新待办", () => {
	assert.deepEqual(
		Array.from({ length: 8 }, (_, i) => phaseIndex(`D${i + 1}`)),
		[0, 0, 0, 1, 2, 2, 3, 3],
	);
	const dir = mkdtempSync(join(tmpdir(), "pcb-workflow-"));
	try {
		const store = new CaseStore(dir);
		const blocked = { code: "STAGE_PREREQUISITE_MISSING" };
		for (const stage of ["D7", "D8"]) assert.throws(() => store.create("owner", { stage }), blocked);
		const record = store.create("owner", { stage: "D5" });
		const patch = (data: Parameters<CaseStore["update"]>[2]) => store.update("owner", record.id, data);
		assert.equal(needsVerification(record), true);
		assert.throws(() => patch({ stage: "D7" }), blocked);
		assert.throws(() => patch({ closure: { status: "closed" } }), blocked);
		assert.throws(
			() => patch({ closure: { status: "closed", validation: "false", prevention: true, reportIssued: true } }),
			{ code: "INVALID_INPUT" },
		);
		const validated = patch({ closure: { status: "open", validation: true } });
		assert.equal(validated.stage, "D7");
		assert.equal(isClosed(validated), false);
		assert.throws(() => patch({ stage: "D8" }), blocked);
		const closed = patch({ closure: { status: "closed", validation: true, prevention: true, reportIssued: true } });
		assert.equal(closed.stage, "D8");
		assert.equal(progressLabel(closed), "已结案");
		assert.throws(() => patch({ stage: "D4" }), blocked);
		assert.equal(patch({ closure: { status: "open", validation: true } }).stage, "D7");
		const reopened = patch({ closure: { status: "open", validation: false } });
		assert.equal(reopened.stage, "D6");
		assert.equal(needsVerification(store.get("owner", record.id)), true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
