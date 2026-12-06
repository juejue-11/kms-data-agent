import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

test("网页 API 以 POST 传递案件查询条件", async () => {
	const source = await readFile(new URL("../../web-ui/js/client.js", import.meta.url), "utf8");
	const calls: Array<{ url: string; options: { method?: string; body?: string } }> = [];
	const fetchImpl = async (url: string, options: { method?: string; body?: string }) => {
		calls.push({ url, options });
		return {
			ok: true,
			status: 200,
			headers: new Headers({ "content-type": "application/json" }),
			text: async () => JSON.stringify({ status: "ok", results: [], total: 0, truncated: false }),
		};
	};
	const context = vm.createContext({
		window: { location: { origin: "https://example.test" } },
		Headers,
		URL,
		URLSearchParams,
		fetchImpl,
	});
	vm.runInContext(source, context);
	const result = await (
		vm.runInContext("new window.PcbApi({ baseUrl: 'https://example.test', fetchImpl })", context) as {
			queryCase: (caseId: string, filters: Record<string, string | number>) => Promise<Record<string, unknown>>;
		}
	).queryCase("case/1", {
		attachmentId: "att-1",
		term: "曝光能量",
		from: "2026-12-01T00:00:00Z",
		limit: 5,
	});

	assert.equal(result.status, "ok");
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url, "https://example.test/api/cases/case%2F1/query");
	assert.equal(calls[0]?.options.method, "POST");
	assert.deepEqual(JSON.parse(calls[0]?.options.body || "{}"), {
		attachmentId: "att-1",
		term: "曝光能量",
		from: "2026-12-01T00:00:00Z",
		limit: 5,
	});
});
