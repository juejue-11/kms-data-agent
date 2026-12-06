import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, test } from "node:test";
import { closeReportBrowser, createPdfReport, createPptxReport } from "../../app/cases/report-export.ts";
import type { CaseReport, ComplaintCase } from "../../app/cases/types.ts";
import { reportPaper } from "../../web-ui/cases/js/panels.js";

const report: CaseReport = {
	id: "report-test",
	title: "油墨擦花 · 8D 质量改善报告",
	createdAt: "2026-11-21T00:00:00.000Z",
	sections: [
		{ title: "D1 组建团队", text: "负责人：测试" },
		{ title: "D2 问题描述", text: "不良数量：236/288" },
		{ title: "D3 临时围堵", text: "持续跟进" },
		{ title: "D4 根因分析", text: "曝光能量待核查" },
		{ title: "D5 纠正措施", text: "待验证" },
		{ title: "D6 效果验证", text: "效果验证待完成" },
		{ title: "D7 预防再发", text: "未修订" },
		{ title: "D8 结案", text: "未结案" },
	],
	sources: [{ id: "evidence-1", title: "原始报告", source: "customer-report.pptx", location: "第 21 页" }],
	internalNotes: ["D6 效果验证待完成"],
	caseSnapshot: {
		number: "CS2026072701",
		title: "油墨擦花",
		customer: "光祥",
		part: "C736EE0466177A",
		customerPart: "P0156-AFXX-4C54-V0.1E(2.0)",
		batch: "2126",
		quantity: 236,
		quantityTotal: 288,
		defectRate: "80.9%",
		severity: "critical",
		closure: { status: "open", validation: false, prevention: false },
	},
};

const record: ComplaintCase = {
	id: "case-test",
	number: "CS2026072701",
	title: "油墨擦花",
	customer: "光祥",
	part: "C736EE0466177A",
	customerPart: "P0156-AFXX-4C54-V0.1E(2.0)",
	batch: "2126",
	description: "不良 236/288",
	spec: "",
	measured: "",
	quantity: 236,
	quantityTotal: 288,
	defectRate: "80.9%",
	owner: "测试",
	severity: "critical",
	stage: "D6",
	createdAt: "2026-11-21T00:00:00.000Z",
	updatedAt: "2026-11-21T00:00:00.000Z",
	evidence: [],
	hypotheses: [],
	actions: [],
	reports: [report],
	activity: [],
	stageNotes: {},
	attachments: [],
	closure: { status: "open", validation: false, prevention: false },
};

const edgePath = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const canCreatePdf = Boolean(
	process.env.PCB_REPORT_BROWSER || process.env.PCB_REPORT_BROWSER_CHANNEL || existsSync(edgePath),
);

after(closeReportBrowser);

test("报告预览与 PDF 使用同一报告模板并保留版本快照", { skip: !canCreatePdf }, async () => {
	const changedCase = { ...record, quantity: 1, quantityTotal: 2, defectRate: "50.0%", severity: "minor" as const };
	const preview = reportPaper(changedCase, report, {});
	assert.match(preview, /236\/288/);
	assert.match(preview, /80\.9%/);
	assert.match(preview, /严重/);
	assert.match(preview, /第 21 页/);
	const hiddenPreview = reportPaper(changedCase, report, { hideInternal: true });
	assert.match(hiddenPreview, /class="report-paper hide-internal"/);
	assert.match(hiddenPreview, /D6 效果验证待完成/);
	const pdf = await createPdfReport(report, changedCase);
	const pptx = await createPptxReport(report);
	assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
	assert.match(pdf.toString("latin1"), /\/MediaBox/);
	assert.deepEqual([...pptx.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
	assert.ok(pdf.byteLength > 1000);
	assert.ok(pptx.byteLength > 1000);
});
