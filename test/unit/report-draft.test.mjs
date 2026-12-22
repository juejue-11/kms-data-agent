import assert from "node:assert/strict";
import { test } from "node:test";
import { initialCases } from "../../app/cases/seed-cases.ts";
import { buildDraft, draftWarnings, recommendedType } from "../../web-ui/cases/js/report-draft.js";

const [sagem, guangxiang] = initialCases;

test("真实种子案件根据调查进度推荐质量分析", () => {
	assert.equal(recommendedType(sagem), "analysis");
	assert.equal(recommendedType(guangxiang), "analysis");
	assert.equal(recommendedType({}), "initial");
});

test("完整闭环证据才推荐完整 8D", () => {
	const closed = {
		...sagem,
		stage: "D8",
		actions: sagem.actions.map((action) => ({ ...action, status: "done" })),
		stageNotes: {
			...sagem.stageNotes,
			d6: "效果验证已完成并确认无再发",
			d7: "预防再发文件已修订并完成确认",
		},
		closure: {
			status: "closed",
			validation: true,
			prevention: true,
			reportIssued: true,
			note: "效果验证和预防再发均已确认。",
		},
	};

	assert.equal(recommendedType(closed), "8d");
});

test("初步回复只有四节且不泄露内部调查信息", () => {
	const draft = buildDraft(sagem, "initial");
	const text = draft.sections.map((section) => section.text).join("\n");

	assert.equal(draft.reportType, "initial");
	assert.equal(draft.sections.length, 4);
	assert.match(draft.title, /槽孔尺寸超差/);
	assert.match(text, /萨基姆/);
	assert.match(text, /1\.14 mm/);
	assert.doesNotMatch(text, /复检|将继续|提供正式/);
	assert.doesNotMatch(text, /吸尘管|精修刀|ERP|发生原因|流出原因|5Why/);
	assert.ok(draft.sources.some((source) => source.id === "ev-seed-sagem-fields"));
});

test("质量分析五节保留根因、措施和效果未完成状态", () => {
	const draft = buildDraft(sagem, "analysis");
	const text = draft.sections.map((section) => section.text).join("\n");

	assert.equal(draft.reportType, "analysis");
	assert.equal(draft.sections.length, 5);
	assert.match(text, /吸尘管破损/);
	assert.match(text, /来源报告|报告结论/);
	assert.match(text, /效果验证未完成|客户端效果待跟进/);
	assert.ok(draft.sources.some((source) => source.id === "ev-seed-sagem-root"));
});

test("完整 8D 使用 D1 至 D8 八节并保留真实调查数据", () => {
	const draft = buildDraft(guangxiang, "8d");

	assert.deepEqual(
		draft.sections.map((section) => section.title),
		[
			"D1 组建团队",
			"D2 问题描述",
			"D3 临时围堵",
			"D4 根因分析",
			"D5 纠正措施",
			"D6 效果验证",
			"D7 预防再发",
			"D8 结案",
		],
	);
	const text = draft.sections.map((section) => section.text).join("\n");
	assert.match(text, /310 mJ/);
	assert.match(text, /目视检出能力不足/);
	assert.match(text, /持续跟进/);
	assert.match(text, /未修订/);
});

test("告警按报告类型报告真实缺口，并拦截初步回复泄露", () => {
	const analysisWarnings = draftWarnings(sagem, buildDraft(sagem, "analysis"));
	assert.ok(analysisWarnings.some((warning) => /效果验证/.test(warning)));
	assert.ok(analysisWarnings.some((warning) => /生产日期|日期口径/.test(warning)));

	const eightDWarnings = draftWarnings(guangxiang, buildDraft(guangxiang, "8d"));
	assert.ok(eightDWarnings.some((warning) => /效果验证/.test(warning)));
	assert.ok(eightDWarnings.some((warning) => /预防再发/.test(warning)));
	assert.ok(eightDWarnings.some((warning) => /结案/.test(warning)));

	const cleanInitial = buildDraft(sagem, "initial");
	const leakedInitial = {
		...cleanInitial,
		sections: [...cleanInitial.sections, { title: "内部调查", text: "D4 根因：ERP 无防呆。" }],
	};
	assert.ok(draftWarnings(sagem, leakedInitial).some((warning) => /内部调查信息/.test(warning)));
});

test("已完成验证、预防再发和签发的 8D 不产生结案缺口告警", () => {
	const closed = {
		...sagem,
		stage: "D8",
		actions: sagem.actions.map((action) => ({ ...action, status: "done" })),
		stageNotes: {
			...sagem.stageNotes,
			d6: "效果验证已完成并确认无再发",
			d7: "预防再发文件已修订并完成确认",
		},
		closure: {
			status: "closed",
			validation: true,
			prevention: true,
			reportIssued: true,
			note: "效果验证和预防再发均已确认。",
		},
	};
	const warnings = draftWarnings(closed, buildDraft(closed, "8d"));

	assert.equal(warnings.some((warning) => /结案条件|未结案/.test(warning)), false);
});
