import { randomUUID } from "node:crypto";
import type { AgentService } from "../agent/agent-service.ts";
import { AppError } from "../contracts/protocol.ts";
import { analyzeReview, askReview } from "./agent.ts";
import { extractReviewDocument } from "./documents.ts";
import { readDrawing } from "./drawing.ts";
import type { ReviewStore } from "./store.ts";

// 上传只存储解析出的正文，不把原始文件写入静态站点。
export async function reviewAction(
	service: AgentService,
	store: ReviewStore,
	owner: string,
	id: string,
	action: string,
	input: Record<string, unknown>,
) {
	const task = store.getVersion(owner, id, input.revision);
	const documents = task.documents ?? [];
	switch (action) {
		case "upload": {
			const { name, base64 } = input;
			if (
				typeof name !== "string" ||
				!name.trim() ||
				name.length > 200 ||
				/[/\\\r\n]/.test(name) ||
				typeof base64 !== "string" ||
				!base64.length ||
				base64.length > 11184812 ||
				!/^[a-z0-9+/]+={0,2}$/i.test(base64)
			)
				throw new AppError("INVALID_INPUT", 400, "请重新选择 8 MB 以内的规格文件");
			if (documents.some((doc) => doc.name === name.trim()))
				throw new AppError("INVALID_INPUT", 409, "已有同名资料，请先移除旧版或更改文件名");
			if (documents.length >= 8) throw new AppError("INVALID_INPUT", 400, "每个任务最多上传 8 份资料");
			const bytes = Buffer.from(base64, "base64");
			if (bytes.length > 8 * 1024 * 1024 || bytes.toString("base64") !== base64)
				throw new AppError("INVALID_INPUT", 400, "文件过大或内容不完整，请重新选择");
			const text = (
				await (/\.(png|jpe?g)$/i.test(name.trim()) ? readDrawing(bytes) : extractReviewDocument(name.trim(), bytes))
			).trim();
			if (!text) throw new AppError("INVALID_INPUT", 422, "未提取到文字，请换用可复制文字的文件");
			if (text.length + documents.reduce((n, d) => n + d.text.length, 0) > 100000)
				throw new AppError("INVALID_INPUT", 413, "资料正文合计超过 10 万字，请拆分任务");
			return store.saveAnalysis(owner, {
				...task,
				documents: [...documents, { id: randomUUID(), name: name.trim(), text, internal: input.internal === true }],
				suggestions: [],
			});
		}
		case "remove": {
			const document = documents.find((doc) => doc.id === input.documentId);
			if (!document) throw new AppError("NOT_FOUND", 404, "资料已移除，请刷新任务");
			// 保留已纳入草稿的条款和人工记录，清除本轮机器建议。
			return store.saveAnalysis(owner, {
				...task,
				documents: documents.filter((d) => d !== document),
				suggestions: [],
			});
		}
		case "analyze":
			return store.saveAnalysis(owner, await analyzeReview(service, owner, task));
		case "ask":
			return askReview(service, owner, task, input.question);
		default:
			throw new AppError("NOT_FOUND", 404, "未找到此操作");
	}
}
