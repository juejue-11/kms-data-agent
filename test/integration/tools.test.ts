// 使用真实 Pi 工具调度验证上下文检索、允许列表、KB 优先、预算、取消和证据回查。
// 检索通过依赖注入替换，不连接外部知识库或搜索服务。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type FauxResponseStep, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { AgentService } from "../../app/agent/agent-service.ts";
import { loadConfig } from "../../app/config.ts";
import type { BusinessEvent, RequestResult } from "../../app/contracts/protocol.ts";
import { projectEvidence, validate } from "../../app/evidence/evidence-service.ts";
import { createHttpServer } from "../../app/http/app.ts";
import { runtimeFromModel } from "../../app/runtime/pi-runtime.ts";
import { type PcbExtensionDeps, tools } from "../../app/tools/pcb-extension.ts";
import { SettingsManager } from "../../packages/coding-agent/src/core/settings-manager.ts";
import { createHarness, getMessageText } from "../../packages/coding-agent/test/suite/harness.ts";
import type { RetrievalResult } from "../../rag/retrieve.d.ts";

const empty: RetrievalResult = { status: "no_results", backend: "ragflow", evidence: [] };
const evidence: RetrievalResult = {
	status: "ok",
	backend: "ragflow",
	evidence: [
		{
			evidenceId: "ev_scratch",
			sourceType: "knowledge_base",
			title: "划伤判定资料",
			text: "确认板面划伤深度、是否露铜，按受控检验标准区分。",
			retrievedAt: "2026-10-21T00:00:00Z",
			documentId: "doc-scratch",
			chunkId: "chunk-1",
		},
	],
};
async function setup(deps: PcbExtensionDeps = {}, configOverrides: NodeJS.ProcessEnv = {}) {
	// 保留生产工具扩展与会话流程，只替换模型响应和检索适配器。
	const root = mkdtempSync(join(tmpdir(), "pcb-tools-integration-"));
	const harness = await createHarness();
	const config = loadConfig({
		PCB_DATA_DIR: root,
		PCB_WORKSPACE_DIR: join(root, "workspace"),
		PI_CODING_AGENT_DIR: join(root, "agent"),
		...configOverrides,
	});
	const service = new AgentService({
		config,
		runtime: runtimeFromModel(config, harness.session.modelRuntime, () =>
			SettingsManager.inMemory({
				defaultProvider: harness.getModel().provider,
				defaultModel: harness.getModel().id,
				retry: { enabled: false },
				cacheWarming: "off",
				compaction: { keepRecentTokens: 20, reserveTokens: 256 },
			}),
		),
		validate,
		tools: (input) => {
			const pcb = tools({
				...input,
				policyConfig: {
					maxToolCalls: config.maxToolCalls,
					allowWebSearch: config.allowWebSearch,
					allowWebOnKbError: config.allowWebOnKbError,
				},
				deps: {
					retrievalTimeoutMs: 1000,
					searchKnowledgeBase: async () => evidence,
					searchWeb: async () => {
						throw new Error("Unexpected external search");
					},
					...deps,
				},
			});
			return { extensions: pcb.extensions, toolNames: [...pcb.toolNames], getPolicy: pcb.getPolicy };
		},
	});
	return {
		root,
		harness,
		config,
		service,
		async run(sessionId: string, message: string) {
			const request = service.submit("owner", sessionId, { requestId: randomUUID(), message });
			request.start!();
			return await request.done!;
		},
		async cleanup() {
			await service.close();
			harness.cleanup();
			rmSync(root, { recursive: true, force: true });
		},
	};
}

test("案件助手只引用当前批次的附件行，且查询结果保持待核对", async () => {
	const env = await setup();
	try {
		const record = env.service.cases.create("owner", { title: "油墨掉屑调查", batch: "LOT-A" });
		const rows = [
			"批次,时间,项目,读数",
			"LOT-A,2026-01-02T03:04:00Z,曝光,321 mJ",
			"LOT-B,2026-01-02T03:05:00Z,曝光,456 mJ",
		];
		env.service.cases.saveAttachment("owner", record.id, {
			name: "曝光记录.csv",
			type: "text/csv",
			base64: Buffer.from(rows.join("\n")).toString("base64"),
		});
		const { sessionId } = env.service.create("owner", record.id);
		env.harness.setResponses([
			(context) => {
				const instructions = JSON.stringify(context);
				assert.match(instructions, /当前阶段：受理与围堵/);
				assert.match(instructions, /效果验证：待验证/);
				assert.match(instructions, /只问一项能改变判定的缺口/);
				return fauxAssistantMessage(fauxToolCall("search_case_records", { query: "曝光" }), {
					stopReason: "toolUse",
				});
			},
			(context) => {
				const output = context.messages
					.filter((entry) => entry.role === "toolResult")
					.map(getMessageText)
					.join("\n");
				assert.match(output, /321 mJ/);
				assert.doesNotMatch(output, /456 mJ|LOT-B/);
				const citation = output.match(/\[E:ev_case_record_[a-f0-9]+\]/)?.[0];
				assert.ok(citation);
				return fauxAssistantMessage(
					`机器提取，待核对：曝光实测 321 mJ。${citation}\n[E:ev_case_record_fabricated]`,
				);
			},
		]);
		const result = await env.run(sessionId, "这批的曝光记录是什么？");
		assert.equal(result.status, "succeeded", result.errorCode);
		assert.deepEqual(result.citationValidation.invalidIds, ["ev_case_record_fabricated"]);
		assert.equal(result.sources.length, 1);
		const [source] = result.sources;
		assert.ok(source);
		assert.equal(source.sourceType, "case_record");
		assert.equal(source.caseSourceKind, "extracted");
		assert.match(source.location ?? "", /第 2 行/);
		assert.ok(source.businessTime);
		assert.deepEqual(env.service.getEvidence("owner", sessionId, source.evidenceId), source);
		assert.throws(() => env.service.getEvidence("other-owner", sessionId, source.evidenceId), /SESSION_NOT_FOUND/);
		assert.deepEqual(env.service.messages("owner", sessionId).messages.at(-1)?.sources, [source]);
		assert.deepEqual(env.service.cases.get("owner", record.id).evidence, []);
		env.service.cases.update("owner", record.id, { batch: "LOT-B" });
		assert.throws(() => env.service.getEvidence("owner", sessionId, source.evidenceId), /EVIDENCE_NOT_FOUND/);
	} finally {
		await env.cleanup();
	}
});

test("real Pi tools consume conversational queries, persist evidence and expose only the allowlist", async () => {
	const queries: string[] = [];
	const env = await setup({
		searchKnowledgeBase: async (query) => {
			queries.push(query);
			return evidence;
		},
	});
	try {
		const { sessionId } = env.service.create("owner");
		env.harness.setResponses([
			(context) => {
				const actual = JSON.stringify(context);
				assert.match(actual, /PCB/);
				assert.match(actual, /在对应句末附上 \[E:ev_xxx\]/);
				assert.doesNotMatch(
					actual,
					/Development Rules|expert coding assistant|"name":"bash"|"name":"read"|"name":"write"/,
				);
				return fauxAssistantMessage(fauxToolCall("search_knowledge_base", { query: "板面划伤" }), {
					stopReason: "toolUse",
				});
			},
			fauxAssistantMessage("需要确认划伤深度。[E:ev_scratch]"),
		]);
		const first = await env.run(sessionId, "板面有划伤");
		assert.equal(first.citationValidation.status, "valid");
		assert.equal(first.sources[0].evidenceId, "ev_scratch");
		env.harness.setResponses([
			(context) => {
				assert.ok(context.messages.some((message) => getMessageText(message).includes("板面有划伤")));
				return fauxAssistantMessage(fauxToolCall("search_knowledge_base", { query: "板面划伤处理及露铜判据" }), {
					stopReason: "toolUse",
				});
			},
			fauxAssistantMessage("先确认是否露铜和划伤深度。"),
		]);
		const second = await env.run(sessionId, "这种缺陷怎么处理？");
		assert.equal(second.status, "succeeded");
		assert.equal(second.citationValidation.status, "not_applicable");
		assert.equal(second.sources[0]?.evidenceId, "ev_scratch");
		assert.deepEqual(queries, ["板面划伤", "板面划伤处理及露铜判据"]);
		const restored = env.service.messages("owner", sessionId).messages.at(-1);
		assert.equal(restored?.sources?.[0]?.evidenceId, "ev_scratch");
		assert.equal(restored?.citationValidation?.status, "not_applicable");
		const live = env.service.registry.instances.get(sessionId)!;
		assert.deepEqual(live.session.getActiveToolNames().sort(), [
			"get_evidence",
			"search_knowledge_base",
			"search_web",
		]);
		assert.equal(projectEvidence(live.manager.getBranch()).length, 1);
		assert.equal(
			live.manager.getBranch().filter((entry) => entry.type === "message" && entry.message.role === "toolResult")
				.length,
			2,
		);
	} finally {
		await env.cleanup();
	}
});

test("标准比对通过会话 HTTP 和 SSE 返回差异及可回查依据，重读历史保持结果一致", async () => {
	const reference = {
		evidenceId: "ev_test_outer_mi",
		sourceType: "knowledge_base",
		title: "测试资料 · 外层线路 MI Rev B",
		text: "试验料号 TEST-01 外层线路最小线宽 0.120 mm，最小线距 0.070 mm。",
		retrievedAt: "2026-12-07T00:00:00Z",
		page: 2,
	} as const;
	const queries: string[] = [];
	const env = await setup({
		searchKnowledgeBase: async (query) => {
			queries.push(query);
			return { status: "ok", backend: "ragflow", evidence: [reference] };
		},
	});
	const server = createHttpServer(env.service, env.root);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const base = `http://127.0.0.1:${address.port}`;
	try {
		const created = await fetch(`${base}/api/sessions`, { method: "POST" });
		const cookie = created.headers.get("set-cookie")?.split(";")[0];
		assert.ok(cookie);
		const { sessionId } = (await created.json()) as { sessionId: string };
		const sessionPath = `${base}/api/sessions/${sessionId}`;
		const input = {
			process: "外层图形",
			requestId: randomUUID(),
			message: "TEST-01 外层线路最小线宽 0.122 mm，最小线距 0.070 mm，成品线宽公差 ±15% 或 ±2 mil 取小。",
			capability: "standard_comparison",
		};
		const comparison = {
			rows: [
				{
					item: "最小线宽",
					customer: "0.122 mm",
					reference: "0.120 mm",
					referenceLabel: "内部 MI Rev B",
					status: "difference",
					difference: "+0.002 mm",
					evidenceIds: [reference.evidenceId],
				},
				{
					item: "最小线距",
					customer: "0.070 mm",
					reference: "0.070 mm",
					referenceLabel: "内部 MI Rev B",
					status: "match",
					evidenceIds: [reference.evidenceId],
				},
				{
					item: "成品线宽公差",
					customer: "±15% 或 ±2 mil 取小",
					status: "missing",
					evidenceIds: [],
				},
			],
			missing: ["内部成品线宽公差", "适用 IPC 版本和等级"],
		};
		env.harness.setResponses([
			(context) => {
				assert.match(JSON.stringify(context), /本轮用户选择的发生工序为外层图形/);
				assert.match(JSON.stringify(context), /standard-comparison/);
				assert.equal(
					context.messages
						.filter((entry) => entry.role === "user")
						.map(getMessageText)
						.at(-1),
					input.message,
				);
				return fauxAssistantMessage(fauxToolCall("search_knowledge_base", { query: "TEST-01 外层线路 MI" }), {
					stopReason: "toolUse",
				});
			},
			fauxAssistantMessage(
				`同一料号外层线路的客户最小线宽要求高 0.002 mm。[E:${reference.evidenceId}]\n\n\`\`\`standard-comparison\n${JSON.stringify(comparison)}\n\`\`\``,
			),
		]);
		const headers = { Cookie: cookie, "Content-Type": "application/json", Accept: "text/event-stream" };
		const submit = (body: { requestId: string; message: string; capability?: unknown; process?: unknown }) =>
			fetch(`${sessionPath}/messages`, { method: "POST", headers, body: JSON.stringify(body) });
		const response = await submit(input);
		assert.equal(response.status, 200);
		assert.match(response.headers.get("content-type")!, /text\/event-stream/);
		const events = (await response.text())
			.split("\n")
			.filter((line) => line.startsWith("data: "))
			.map((line) => JSON.parse(line.slice(6)) as BusinessEvent);
		assert.doesNotMatch(JSON.stringify(events), /```standard-comparison/);
		const result = events.find((event) => event.type === "request_finished")?.payload as RequestResult | undefined;
		assert.ok(result);
		assert.equal(result.status, "succeeded", result.errorCode);
		assert.equal(result.process, input.process);
		assert.equal(result.knowledge?.status, "matched");
		assert.equal(result.knowledge?.hits, 1);
		assert.deepEqual(result.citedKnowledgeIds, [reference.evidenceId]);
		assert.deepEqual(events.filter((event) => event.type === "knowledge_snapshot").at(-1)?.payload, result.knowledge);
		assert.equal(result.capability, "standard_comparison");
		assert.deepEqual(result.standardComparison, comparison);
		assert.doesNotMatch(result.reply, /```standard-comparison/);
		assert.deepEqual(queries, ["TEST-01 外层线路 MI"]);
		assert.equal(result.sources[0]?.evidenceId, reference.evidenceId);
		assert.equal(result.citationValidation.status, "valid");

		const get = (resource: string) => fetch(`${sessionPath}/${resource}`, { headers: { Cookie: cookie } });
		const retrieved = await get(`requests/${input.requestId}`);
		assert.deepEqual(await retrieved.json(), result);
		env.service.reap(Date.now() + 1_000_000);
		const history = await get("messages");
		const { messages } = (await history.json()) as {
			messages: {
				role: string;
				content: string;
				process?: string;
				knowledge?: RequestResult["knowledge"];
				capability?: string;
				standardComparison?: unknown;
			}[];
		};
		assert.deepEqual(
			messages.map((message) => message.capability),
			[input.capability, input.capability],
		);
		assert.equal(messages[0]?.process, input.process);
		assert.deepEqual(messages[1]?.knowledge, result.knowledge);
		assert.equal(messages[0]?.content, input.message);
		assert.equal(messages[1]?.content, result.reply);
		assert.deepEqual(messages[1]?.standardComparison, comparison);
		const preview = await get(`evidence/${reference.evidenceId}`);
		assert.equal(preview.status, 200);
		assert.equal(((await preview.json()) as { text: string }).text, reference.text);

		assert.equal((await submit({ ...input, process: "钻孔" })).status, 409);
		assert.equal((await submit({ ...input, requestId: randomUUID(), process: "非法工序" })).status, 400);
		const replay = await submit(input);
		assert.equal(replay.status, 200);
		assert.equal(env.harness.faux.state.callCount, 2);
		assert.equal((await submit({ requestId: input.requestId, message: input.message })).status, 409);
		assert.equal((await submit({ ...input, requestId: randomUUID(), capability: "unknown" })).status, 400);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await env.cleanup();
	}
});

test("标准比对在内部资料缺失时不调用外部搜索，也不投影虚构引用", async () => {
	let webCalls = 0;
	const env = await setup(
		{
			searchKnowledgeBase: async () => empty,
			searchWeb: async () => {
				webCalls += 1;
				return empty;
			},
		},
		{ PCB_ALLOW_WEB_SEARCH: "true", PCB_ALLOW_WEB_ON_KB_ERROR: "true" },
	);
	try {
		const { sessionId } = env.service.create("owner");
		const comparison = {
			rows: [
				{
					item: "最小线宽",
					customer: "0.122 mm",
					reference: "0.120 mm",
					status: "difference",
					difference: "+0.002 mm",
					evidenceIds: ["ev_fabricated_mi"],
				},
			],
			missing: [],
		};
		env.harness.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("search_knowledge_base", { query: "外层线路 MI" }),
					fauxToolCall("search_web", { query: "客户提供的试验规格原文" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(`待补内部 MI。\n\n\`\`\`standard-comparison\n${JSON.stringify(comparison)}\n\`\`\``),
		]);
		const submission = env.service.submit("owner", sessionId, {
			requestId: randomUUID(),
			message: "客户试验规格：外层线路最小线宽 0.122 mm。",
			capability: "standard_comparison",
		});
		const result = await submission.done!;
		assert.equal(result.status, "succeeded", result.errorCode);
		assert.equal(webCalls, 0);
		assert.deepEqual(result.sources, []);
		assert.ok(!result.standardComparison?.rows.some((row) => row.status === "difference"));
		assert.doesNotMatch(result.reply, /standard-comparison|ev_fabricated_mi|0\.120 mm/);

		env.harness.setResponses([
			(context) => {
				assert.doesNotMatch(
					context.messages
						.filter((entry) => entry.role === "system")
						.map(getMessageText)
						.join("\n"),
					/standard-comparison/,
				);
				return fauxAssistantMessage("普通对话继续。参与比对的标准仍可在历史查看。");
			},
		]);
		const plain = await env.run(sessionId, "换个话题，介绍一下外层工序。");
		assert.equal(plain.status, "succeeded", plain.errorCode);
		assert.equal(plain.capability, undefined);
		assert.equal(plain.standardComparison, undefined);
	} finally {
		await env.cleanup();
	}
});

test("uncited retrieval previews stay within their request during history restore and request polling", async () => {
	let searchCount = 0;
	const env = await setup({
		searchKnowledgeBase: async () => ({
			...evidence,
			evidence: [{ ...evidence.evidence[0], evidenceId: `ev_round_${++searchCount}` }],
		}),
	});
	try {
		const { sessionId } = env.service.create("owner");
		for (let round = 1; round <= 2; round++) {
			env.harness.setResponses([
				fauxAssistantMessage(fauxToolCall("search_knowledge_base", { query: `划伤检查 ${round}` }), {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage(`第 ${round} 轮：确认划伤深度。`),
			]);
			const result = await env.run(sessionId, `检查第 ${round} 个问题`);
			assert.deepEqual(
				result.sources.map((source) => source.evidenceId),
				[`ev_round_${round}`],
			);
			assert.equal(result.citationValidation.status, "not_applicable");
		}
		env.harness.setResponses([fauxAssistantMessage("你好。")]);
		const greeting = await env.run(sessionId, "你好");
		assert.deepEqual(greeting.sources, []);
		env.service.reap(Date.now() + 1_000_000);
		const restored = env.service
			.messages("owner", sessionId)
			.messages.filter((message) => message.role === "assistant");
		assert.deepEqual(
			restored.map((message) => message.sources?.map((source) => source.evidenceId)),
			[["ev_round_1"], ["ev_round_2"], []],
		);
		for (const message of restored) {
			const polled = env.service.request("owner", sessionId, message.requestId!);
			assert.deepEqual(polled.sources, message.sources);
		}
		assert.equal(env.service.getEvidence("owner", sessionId, "ev_round_1").text, evidence.evidence[0].text);
	} finally {
		await env.cleanup();
	}
});

test("same-batch tools execute in order and web policy is checked at execution time", async () => {
	// 故意先请求联网，再查 KB，再联网，确保策略按实际执行顺序而非整批预判。
	const order: string[] = [];
	const env = await setup(
		{
			searchKnowledgeBase: async () => {
				order.push("kb");
				return empty;
			},
			searchWeb: async () => {
				order.push("web");
				return {
					status: "ok",
					backend: "duckduckgo",
					evidence: [
						{
							evidenceId: "ev_web",
							sourceType: "web",
							text: "网络候选，需对照内部标准。",
							title: "外部说明",
							url: "https://example.com/pcb",
							retrievedAt: "now",
						},
					],
				};
			},
		},
		{ PCB_ALLOW_WEB_SEARCH: "true" },
	);
	try {
		const { sessionId } = env.service.create("owner");
		env.harness.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("search_web", { query: "板面划伤" }),
					fauxToolCall("search_knowledge_base", { query: "板面划伤" }),
					fauxToolCall("search_web", { query: "板面划伤" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("内部无命中，网络资料仅作为候选。[E:ev_web]"),
		]);
		const result = await env.run(sessionId, "板面划伤");
		assert.equal(result.status, "succeeded");
		assert.deepEqual(order, ["kb", "web"]);
		assert.equal(result.sources[0].sourceType, "web");
	} finally {
		await env.cleanup();
	}
});

test("disabled web and KB failure cannot be mistaken for a successful empty search", async () => {
	let webCalls = 0;
	for (const allowWeb of [false, true]) {
		const env = await setup(
			{
				searchKnowledgeBase: async () => {
					throw new Error("controlled KB outage");
				},
				searchWeb: async () => {
					webCalls++;
					return empty;
				},
			},
			{ PCB_ALLOW_WEB_SEARCH: String(allowWeb) },
		);
		try {
			const { sessionId } = env.service.create("owner");
			env.harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("search_knowledge_base", { query: "板面划伤" }),
						fauxToolCall("search_web", { query: "板面划伤" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("知识库服务故障，资料不足，请稍后重试。"),
			]);
			const result = await env.run(sessionId, "板面划伤");
			assert.equal(result.citationValidation.status, "not_applicable");
			const branch = env.service.registry.instances.get(sessionId)!.manager.getBranch();
			assert.ok(
				branch.some(
					(entry) => entry.type === "message" && entry.message.role === "toolResult" && entry.message.isError,
				),
			);
		} finally {
			await env.cleanup();
		}
	}
	assert.equal(webCalls, 0);
});

test("budget exhaustion terminates the native run without extra adapter or model calls", async () => {
	let searches = 0;
	const env = await setup(
		{
			searchKnowledgeBase: async () => {
				searches++;
				return empty;
			},
		},
		{ PCB_MAX_TOOL_CALLS: "2" },
	);
	try {
		const { sessionId } = env.service.create("owner");
		env.harness.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("search_knowledge_base", { query: "划伤一" }),
					fauxToolCall("search_knowledge_base", { query: "划伤二" }),
					fauxToolCall("search_knowledge_base", { query: "划伤三" }),
				],
				{ stopReason: "toolUse" },
			),
		]);
		const result = await env.run(sessionId, "板面划伤");
		assert.equal(result.status, "failed");
		assert.equal(result.errorCode, "TOOL_BUDGET_EXCEEDED");
		assert.equal(searches, 2);
		assert.equal(env.harness.faux.state.callCount, 1);
	} finally {
		await env.cleanup();
	}
});

test("cancel aborts in-flight retrieval and frees the session for the next request", async () => {
	// 等检索真正进入等待后再取消，验证信号传到活动工具而非仅改请求状态。
	let entered!: () => void;
	const started = new Promise<void>((resolve) => {
		entered = resolve;
	});
	let sawAbort = false;
	const env = await setup({
		searchKnowledgeBase: async (_query, options) => {
			entered();
			await new Promise<void>((resolve) => {
				options!.signal!.addEventListener(
					"abort",
					() => {
						sawAbort = true;
						resolve();
					},
					{ once: true },
				);
			});
			return empty;
		},
	});
	try {
		const { sessionId } = env.service.create("owner");
		env.harness.setResponses([
			fauxAssistantMessage(fauxToolCall("search_knowledge_base", { query: "板面划伤" }), { stopReason: "toolUse" }),
		]);
		const requestId = randomUUID();
		const request = env.service.submit("owner", sessionId, { requestId, message: "板面划伤" });
		request.start!();
		await started;
		const result = await env.service.cancel("owner", sessionId, requestId);
		assert.equal(result.status, "cancelled");
		assert.ok(sawAbort);
		env.harness.setResponses([fauxAssistantMessage("可继续使用")]);
		assert.equal((await env.run(sessionId, "继续")).status, "succeeded");
	} finally {
		await env.cleanup();
	}
});

test("get_evidence recovers original persisted tool evidence after native compaction and invalid citations remain visible", async () => {
	const env = await setup();
	try {
		const { sessionId } = env.service.create("owner");
		env.harness.setResponses([
			fauxAssistantMessage(fauxToolCall("search_knowledge_base", { query: "板面划伤" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("待确认深度及露铜。[E:ev_scratch]"),
			fauxAssistantMessage("已记录厚度1.6mm并排除起泡。"),
		]);
		await env.run(sessionId, "板面有划伤");
		await env.run(sessionId, "厚度1.6mm，排除起泡");
		const live = env.service.registry.instances.get(sessionId)!;
		const captured: string[] = [];
		const summary: FauxResponseStep = (context) => {
			captured.push(context.messages.map(getMessageText).join("\n"));
			return fauxAssistantMessage("板面划伤，1.6mm，排除起泡，证据[E:ev_scratch]，待确认深度和露铜。");
		};
		env.harness.setResponses([summary, summary]);
		await live.session.compact();
		assert.ok(captured.some((text) => text.includes("ev_scratch")));
		env.harness.setResponses([
			fauxAssistantMessage(fauxToolCall("get_evidence", { evidenceIds: ["ev_scratch", "ev_other"] }), {
				stopReason: "toolUse",
			}),
			(context) => {
				const original = context.messages.findLast(
					(message) => message.role === "toolResult" && message.toolName === "get_evidence",
				);
				assert.match(getMessageText(original), /确认板面划伤深度、是否露铜/);
				assert.match(getMessageText(original), /missing_evidence_ids=ev_other/);
				return fauxAssistantMessage("原始资料见[E:ev_scratch]，未知引用[E:ev_other]需核对。");
			},
		]);
		const result = await env.run(sessionId, "请取回原始证据");
		assert.equal(result.citationValidation.status, "invalid");
		assert.deepEqual(result.citationValidation.invalidIds, ["ev_other"]);
		assert.equal(result.sources[0].evidenceId, "ev_scratch");
	} finally {
		await env.cleanup();
	}
});

test("request deadline cancels a native model call and records a stable timeout terminal", async () => {
	const env = await setup({}, { PCB_REQUEST_TIMEOUT_MS: "200" });
	try {
		const { sessionId } = env.service.create("owner");
		env.harness.setResponses([
			async (_context, options) => {
				assert.ok(options?.signal);
				await new Promise<void>((resolve) => {
					if (options.signal!.aborted) resolve();
					else options.signal!.addEventListener("abort", () => resolve(), { once: true });
				});
				return fauxAssistantMessage("未完成", { stopReason: "aborted" });
			},
		]);
		const result = await env.run(sessionId, "等待到超时");
		assert.equal(result.status, "failed");
		assert.equal(result.errorCode, "REQUEST_TIMEOUT");
		env.harness.setResponses([fauxAssistantMessage("超时后可继续")]);
		assert.equal((await env.run(sessionId, "重新提问")).status, "succeeded");
	} finally {
		await env.cleanup();
	}
});

test("聊天附件参与分析，历史仅展示问题和文件名，同一请求不能替换文件", async () => {
	const env = await setup();
	try {
		const { sessionId } = env.service.create("owner");
		const message = "核对线宽";
		const attachment = { name: "测量.csv", base64: Buffer.from("线宽,单位\n0.127,mm").toString("base64") };
		const input = { requestId: randomUUID(), message, attachments: [attachment] };
		env.harness.setResponses([
			(context) => {
				assert.match(context.messages.map(getMessageText).join("\n"), /0\.127/);
				return fauxAssistantMessage("收到测量值");
			},
		]);
		const submission = env.service.submit("owner", sessionId, input);
		const result = await submission.done!;
		assert.equal(result.status, "succeeded");
		const history = env.service.messages("owner", sessionId).messages;
		assert.equal(history[0]?.content, message);
		assert.deepEqual(history[0]?.attachments, [attachment.name]);
		assert.equal(env.service.submit("owner", sessionId, input).duplicate, true);
		assert.throws(
			() => env.service.submit("owner", sessionId, { ...input, attachments: [{ ...attachment, base64: "YWJj" }] }),
			{ code: "REQUEST_ID_CONFLICT" },
		);
		assert.throws(
			() => env.service.submit("owner", sessionId, { ...input, attachments: Array(4).fill(attachment) }),
			{ code: "INVALID_INPUT" },
		);
	} finally {
		await env.cleanup();
	}
});
