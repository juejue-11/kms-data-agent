import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { createPdfReport, createPptxReport } from "../../app/cases/report-export.ts";
import type { CaseReport } from "../../app/cases/types.ts";

const report: CaseReport = {
	id: "report-test",
	title: "客诉 8D 报告",
	createdAt: "2026-11-21T00:00:00.000Z",
	sections: [{ title: "D6 效果验证", text: "效果验证待完成" }],
	sources: [{ id: "evidence-1", title: "原始报告", source: "customer-report.pptx", location: "第 21 页" }],
	caseSnapshot: { customer: "萨基姆", part: "C390CC0463705C0", batch: "2611" },
};

const fontPath = process.env.PCB_REPORT_FONT || "C:/Windows/Fonts/simhei.ttf";
const canCreatePdf = existsSync(fontPath);

test("报告导出生成包含内容的 PDF 和 PPTX 文件", { skip: !canCreatePdf }, async () => {
	process.env.PCB_REPORT_FONT = fontPath;
	const pdf = await createPdfReport(report);
	const pptx = await createPptxReport(report);
	assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
	assert.deepEqual([...pptx.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
	assert.ok(pdf.byteLength > 1000);
	assert.ok(pptx.byteLength > 1000);
});
