import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CaseStore } from "../../app/cases/case-store.ts";

test("真实案件初始化按所有者幂等保存原件和闭环状态", () => {
	const temporary = mkdtempSync(join(tmpdir(), "pcb-case-seed-"));
	const sourceDir = join(temporary, "source");
	const dataDir = join(temporary, "data");
	mkdirSync(sourceDir);
	const sourceBytes = new Map<string, Buffer>();
	for (const name of ["b55146301a69461416de0c1ae35cd8a3.pptx", "c02a14cc609e63555ac32cd73f3714fc.pptx"]) {
		const bytes = Buffer.from(`原始文件：${name}`);
		sourceBytes.set(name, bytes);
		writeFileSync(join(sourceDir, name), bytes);
	}
	try {
		const store = new CaseStore(dataDir);
		const first = store.ensureInitialCases("owner-a", sourceDir);
		const repeated = store.ensureInitialCases("owner-a", sourceDir);
		const otherOwner = store.ensureInitialCases("owner-b", sourceDir);
		assert.equal(first.length, 2);
		assert.equal(repeated.length, 2);
		assert.equal(otherOwner.length, 2);
		assert.deepEqual(repeated.map((record) => record.number).sort(), ["CS20260702001", "CS2026072701"]);
		const sagem = repeated.find((record) => record.number === "CS20260702001");
		const guangxiang = repeated.find((record) => record.number === "CS2026072701");
		assert.ok(sagem && guangxiang);
		assert.equal(sagem.productionDateStatus, "needs-review");
		assert.equal(sagem.closure?.validation, false);
		assert.equal(guangxiang.closure?.validation, false);
		assert.equal(sagem.owner, "彭磊");
		assert.equal(sagem.evidence.length, 12);
		assert.equal(guangxiang.evidence.length, 13);
		assert.match(sagem.stageNotes.team || "", /熊守良/);
		assert.match(guangxiang.stageNotes.team || "", /刘星星/);
		assert.equal(sagem.actions.find((item) => item.id === "act-seed-sagem-erp")?.status, "verify");
		assert.equal(guangxiang.actions.length, 3);
		assert.throws(() => store.update("owner-a", sagem.id, { stage: "D7" }), { code: "STAGE_PREREQUISITE_MISSING" });
		for (const record of repeated) {
			const attachment = record.attachments[0];
			assert.equal(attachment.parseStatus, "unsupported");
			assert.deepEqual(
				store.attachmentBytes("owner-a", record.id, attachment.id).bytes,
				sourceBytes.get(attachment.name),
			);
		}
		store.update("owner-a", sagem.id, { title: "A 侧编辑" });
		assert.equal(
			store.get("owner-b", sagem.id).title,
			otherOwner.find((record) => record.number === sagem.number)?.title,
		);
	} finally {
		rmSync(temporary, { recursive: true, force: true });
	}
});

test("初始化保留同编号的现有用户案件", () => {
	const temporary = mkdtempSync(join(tmpdir(), "pcb-case-preserve-"));
	const sourceDir = join(temporary, "source");
	mkdirSync(sourceDir);
	for (const name of ["b55146301a69461416de0c1ae35cd8a3.pptx", "c02a14cc609e63555ac32cd73f3714fc.pptx"])
		writeFileSync(join(sourceDir, name), Buffer.from(name));
	try {
		const store = new CaseStore(join(temporary, "data"));
		store.create("owner-a", { number: "CS20260702001", title: "用户已有案件" });
		const records = store.ensureInitialCases("owner-a", sourceDir);
		assert.equal(records.find((record) => record.number === "CS20260702001")?.title, "用户已有案件");
		assert.equal(
			records.some((record) => record.number === "CS2026072701"),
			true,
		);
	} finally {
		rmSync(temporary, { recursive: true, force: true });
	}
});

test("种子资料升级补入报告内容并保留用户证据", () => {
	const temporary = mkdtempSync(join(tmpdir(), "pcb-case-upgrade-"));
	const sourceDir = join(temporary, "source");
	const dataDir = join(temporary, "data");
	mkdirSync(sourceDir);
	for (const name of ["b55146301a69461416de0c1ae35cd8a3.pptx", "c02a14cc609e63555ac32cd73f3714fc.pptx"])
		writeFileSync(join(sourceDir, name), Buffer.from(name));
	try {
		const store = new CaseStore(dataDir);
		const seedCase = store.ensureInitialCases("owner-a", sourceDir).find((item) => item.number === "CS20260702001");
		assert.ok(seedCase);
		const path = join(
			dataDir,
			"owners",
			createHash("sha256").update("owner-a").digest("hex"),
			"cases",
			`${seedCase.id}.json`,
		);
		// 模拟旧版本种子案件：只保留少量报告字段，并加入一条用户证据和措施。
		const persisted = JSON.parse(readFileSync(path, "utf8"));
		persisted.case.seedRevision = 1;
		persisted.case.evidence = [
			...persisted.case.evidence.slice(0, 1),
			{
				id: "ev-user-note",
				title: "用户补充记录",
				kind: "人工记录",
				source: "现场访谈",
				location: "",
				date: "",
				excerpt: "用户补充的独立证据。",
				status: "pending",
			},
		];
		persisted.case.hypotheses = [];
		persisted.case.actions = [
			{ id: "act-user-note", title: "用户补充措施", owner: "", due: "", status: "todo", acceptance: "" },
		];
		persisted.case.stageNotes = {};
		writeFileSync(path, JSON.stringify(persisted));
		const upgraded = store.ensureInitialCases("owner-a", sourceDir).find((item) => item.id === seedCase.id);
		assert.ok(upgraded);
		assert.equal(upgraded.seedRevision, 3);
		assert.equal(upgraded.evidence.length, 13);
		assert.ok(upgraded.evidence.some((item) => item.id === "ev-user-note"));
		assert.ok(upgraded.evidence.some((item) => item.id === "ev-seed-sagem-team"));
		assert.ok(upgraded.actions.some((item) => item.id === "act-user-note"));
		assert.match(upgraded.stageNotes.team || "", /白丽晶/);
		assert.equal(upgraded.activity[0]?.text, "已补充原始报告 D1–D7 资料");
		const repeated = store.ensureInitialCases("owner-a", sourceDir).find((item) => item.id === seedCase.id);
		assert.equal(repeated?.evidence.length, upgraded.evidence.length);
		assert.equal(repeated?.activity.filter((item) => item.text === "已补充原始报告 D1–D7 资料").length, 1);
	} finally {
		rmSync(temporary, { recursive: true, force: true });
	}
});

test("CSV 查询记录保留业务时间和带逗号字段", () => {
	const temporary = mkdtempSync(join(tmpdir(), "pcb-case-csv-"));
	try {
		const store = new CaseStore(temporary);
		const record = store.create("owner-a", { title: "查询测试" });
		const contents = Buffer.from('timestamp,event\n2026-11-21T07:30:00Z,"报警,负压偏低"', "utf8");
		const attachment = store.saveAttachment("owner-a", record.id, {
			name: "alarm.csv",
			type: "text/csv",
			base64: contents.toString("base64"),
		});
		assert.equal(attachment.parseStatus, "parsed");
		assert.equal(attachment.records?.[0]?.timestamp, "2026-11-21T07:30:00Z");
		assert.equal(attachment.records?.[0]?.fields?.event, "报警,负压偏低");
	} finally {
		rmSync(temporary, { recursive: true, force: true });
	}
});
