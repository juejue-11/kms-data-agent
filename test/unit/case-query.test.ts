import assert from "node:assert/strict";
import { test } from "node:test";
import { searchCaseAttachments } from "../../app/cases/case-query.ts";
import type { ComplaintCase } from "../../app/cases/types.ts";

function caseWith(attachments: ComplaintCase["attachments"], batch = "B-1"): ComplaintCase {
	return {
		id: "case-query-test",
		number: "CS-QUERY-TEST",
		title: "查询测试案件",
		customer: "测试客户",
		part: "TEST-PART",
		batch,
		description: "",
		spec: "",
		measured: "",
		owner: "",
		severity: "major",
		stage: "D4",
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		evidence: [],
		hypotheses: [],
		actions: [],
		reports: [],
		activity: [],
		stageNotes: {},
		attachments,
	};
}

test("助手查询默认限定当前案件批次并排除混合批次中的未知记录", () => {
	const result = searchCaseAttachments(
		caseWith([
			{
				id: "att-log",
				name: "曝光记录.csv",
				type: "text/csv",
				byteLength: 300,
				excerpt: "",
				location: "附件：曝光记录.csv",
				parseStatus: "parsed",
				records: [
					{
						line: 2,
						timestamp: "2026-12-01T08:00:00Z",
						text: "批次 B-1，曝光能量 350 mJ",
						fields: { 批次: "B-1" },
					},
					{
						line: 3,
						timestamp: "2026-12-01T09:00:00Z",
						text: "批次 B-2，曝光能量 310 mJ",
						fields: { 批次: "B-2" },
					},
					{ line: 4, timestamp: "2026-12-01T10:00:00Z", text: "曝光能量 999 mJ" },
				],
			},
		]),
		{ scope: "assistant", term: "曝光能量" },
	);

	assert.equal(result.status, "ok");
	assert.equal(result.filters.batch, "B-1");
	assert.equal(result.results.length, 1);
	assert.equal(result.results[0]?.row, 2);
	assert.equal(result.results[0]?.businessTime, "2026-12-01T08:00:00Z");
	assert.equal(result.results[0]?.source.name, "曝光记录.csv");
	assert.match(result.results[0]?.source.location || "", /第 2 行/);
});

test("案件查询保留明确的文件和时间筛选，不自动改用案件批次", () => {
	const result = searchCaseAttachments(
		caseWith([
			{
				id: "att-log",
				name: "设备日志.csv",
				type: "text/csv",
				byteLength: 200,
				excerpt: "",
				location: "附件：设备日志.csv",
				parseStatus: "parsed",
				records: [
					{ line: 2, timestamp: "2026-12-01T08:00:00Z", text: "批次 B-2 报警", fields: { 批次: "B-2" } },
					{ line: 3, timestamp: "2026-12-03T08:00:00Z", text: "批次 B-2 报警已恢复", fields: { 批次: "B-2" } },
				],
			},
		]),
		{
			scope: "case",
			attachmentId: "att-log",
			term: "报警",
			from: "2026-12-02T00:00:00Z",
			to: "2026-12-04T00:00:00Z",
		},
	);

	assert.equal(result.status, "ok");
	assert.deepEqual(result.filters, {
		term: "报警",
		attachmentId: "att-log",
		from: "2026-12-02T00:00:00Z",
		to: "2026-12-04T00:00:00Z",
		scope: "case",
	});
	assert.deepEqual(
		result.results.map((item) => item.row),
		[3],
	);
});

test("案件专属附件没有逐行批次字段时沿用当前案件批次范围", () => {
	const result = searchCaseAttachments(
		caseWith([
			{
				id: "att-report",
				name: "生产报告.pptx",
				type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
				byteLength: 500,
				excerpt: "",
				location: "案件报告",
				parseStatus: "parsed",
				records: [{ line: 14, text: "同一曝光尺格数的能量存在差异。" }],
			},
		]),
		{ scope: "assistant", term: "曝光尺" },
	);

	assert.equal(result.status, "ok");
	assert.equal(result.filters.batch, "B-1");
	assert.equal(result.results.length, 1);
});

test("查询区分无命中、未解析和不存在的来源", () => {
	const emptyParsed = caseWith([
		{
			id: "att-empty",
			name: "空表.csv",
			type: "text/csv",
			byteLength: 10,
			excerpt: "",
			location: "附件：空表.csv",
			parseStatus: "parsed",
			records: [],
		},
	]);
	assert.equal(searchCaseAttachments(emptyParsed, { attachmentId: "att-empty", term: "报警" }).status, "no_match");

	const unsupported = caseWith([
		{
			id: "att-pdf",
			name: "报告.pdf",
			type: "application/pdf",
			byteLength: 10,
			excerpt: "已保存原件",
			location: "附件：报告.pdf",
			parseStatus: "unsupported",
		},
	]);
	assert.equal(
		searchCaseAttachments(unsupported, { attachmentId: "att-pdf", term: "报警" }).unavailableReason,
		"no_parsed_attachments",
	);
	assert.equal(
		searchCaseAttachments(unsupported, { attachmentId: "att-missing" }).unavailableReason,
		"attachment_not_found",
	);
});

test("助手缺少当前案件批次时不跨批次搜索", () => {
	const record = caseWith(
		[
			{
				id: "att-log",
				name: "设备日志.csv",
				type: "text/csv",
				byteLength: 20,
				excerpt: "",
				location: "附件：设备日志.csv",
				parseStatus: "parsed",
				records: [{ line: 2, text: "批次 B-2 报警", fields: { 批次: "B-2" } }],
			},
		],
		"",
	);
	const result = searchCaseAttachments(record, { scope: "assistant", term: "报警" });
	assert.equal(result.status, "unavailable");
	assert.equal(result.unavailableReason, "batch_unavailable");
});

test("助手可从 PPTX 页文本的明确批号定位来源", () => {
	const result = searchCaseAttachments(
		caseWith([
			{
				id: "att-report",
				name: "客诉报告.pptx",
				type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
				byteLength: 20,
				excerpt: "",
				location: "附件：客诉报告.pptx",
				parseStatus: "parsed",
				records: [
					{ line: 7, text: "D2 批号 B-1，曝光能量 350 mJ", fields: { page: "7" } },
					{ line: 8, text: "D2 批号 B-2，曝光能量 310 mJ", fields: { page: "8" } },
				],
			},
		]),
		{ scope: "assistant", term: "曝光能量" },
	);
	assert.equal(result.status, "ok");
	assert.deepEqual(
		result.results.map((item) => item.row),
		[7],
	);
	assert.match(result.results[0]?.source.location || "", /第 7 页/);
});

test("查询结果按 limit 截断并保留来源字段", () => {
	const result = searchCaseAttachments(
		caseWith([
			{
				id: "att-log",
				name: "报警.log",
				type: "text/plain",
				byteLength: 20,
				excerpt: "",
				location: "附件：报警.log",
				parseStatus: "parsed",
				records: [
					{ line: 1, text: "报警一" },
					{ line: 2, text: "报警二" },
				],
			},
		]),
		{ term: "报警", limit: 1 },
	);

	assert.equal(result.status, "ok");
	assert.equal(result.total, 2);
	assert.equal(result.truncated, true);
	assert.equal(result.results.length, 1);
});
