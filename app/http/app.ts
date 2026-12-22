// HTTP 层只处理身份、协议和传输，问答生命周期由 AgentService 统一管理。

import { randomUUID } from "node:crypto";
import { createReadStream, type Stats, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { stageName } from "../../web-ui/cases/js/workflow.js";
import type { AgentService } from "../agent/agent-service.ts";
import { searchCaseAttachments } from "../cases/case-query.ts";
import { CaseStore } from "../cases/case-store.ts";
import { listPptxPageMedia, readPptxPageMedia } from "../cases/pptx-media.ts";
import { createPdfReport, createPptxReport } from "../cases/report-export.ts";
import { writeReportDraft } from "../cases/report-writing.ts";
import type { CaseHypothesis, ComplaintCase, ReportImage } from "../cases/types.ts";
import { repositoryRoot } from "../config.ts";
import { AppError, isTerminal } from "../contracts/protocol.ts";
import { reviewAction } from "../reviews/actions.ts";
import { ReviewStore } from "../reviews/store.ts";
import { checkOrigin, createIdentity } from "./identity.ts";
import { eventStream } from "./stream.ts";

function json(response: ServerResponse, status: number, body: unknown): void {
	response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
	response.end(JSON.stringify(body));
}
function parseAnalysis(reply: string, current: ComplaintCase): CaseHypothesis[] {
	const match = reply.match(/\{[\s\S]*\}/);
	if (!match) throw new AppError("INVALID_AGENT_RESPONSE", 502, "Agent 未返回结构化分析");
	let value: unknown;
	try {
		value = JSON.parse(match[0]);
	} catch {
		throw new AppError("INVALID_AGENT_RESPONSE", 502, "Agent 返回的分析格式无效");
	}
	if (
		!value ||
		typeof value !== "object" ||
		Array.isArray(value) ||
		!Array.isArray((value as Record<string, unknown>).hypotheses)
	)
		throw new AppError("INVALID_AGENT_RESPONSE", 502, "Agent 返回的分析格式无效");
	const hypotheses = (value as { hypotheses: unknown[] }).hypotheses;
	if (hypotheses.length > 12) throw new AppError("INVALID_AGENT_RESPONSE", 502, "Agent 返回的假设数量超出限制");
	const evidenceIds = new Set(current.evidence.filter((item) => item.status === "confirmed").map((item) => item.id));
	return hypotheses.map((item, index) => {
		if (!item || typeof item !== "object" || Array.isArray(item))
			throw new AppError("INVALID_AGENT_RESPONSE", 502, `第 ${index + 1} 条假设格式无效`);
		const raw = item as Record<string, unknown>;
		if (
			typeof raw.title !== "string" ||
			(raw.category !== "occurrence" && raw.category !== "escape") ||
			typeof raw.rationale !== "string" ||
			typeof raw.check !== "string"
		)
			throw new AppError("INVALID_AGENT_RESPONSE", 502, `第 ${index + 1} 条假设缺少必要内容`);
		const existing = current.hypotheses.find(
			(hypothesis) => hypothesis.title === raw.title && hypothesis.category === raw.category,
		);
		const citations = (input: unknown): string[] =>
			Array.isArray(input)
				? [...new Set(input.filter((id): id is string => typeof id === "string" && evidenceIds.has(id)))]
				: [];
		const supportIds = citations(raw.supportIds);
		const counterIds = citations(raw.counterIds);
		return {
			id: existing?.id ?? randomUUID(),
			title: raw.title.trim().slice(0, 300),
			category: raw.category,
			rationale: raw.rationale.trim().slice(0, 3000),
			check: raw.check.trim().slice(0, 3000),
			counterCondition: typeof raw.counterCondition === "string" ? raw.counterCondition.trim().slice(0, 3000) : "",
			status: supportIds.length > 0 ? "supported" : "pending",
			supportIds,
			counterIds,
		};
	});
}
async function analyzeCase(
	service: AgentService,
	cases: CaseStore,
	ownerId: string,
	caseId: string,
): Promise<ComplaintCase> {
	const current = cases.get(ownerId, caseId);
	const temporary = service.create(ownerId, caseId);
	try {
		const prompt = [
			"请根据下列客诉资料与正式证据整理调查假设。",
			"只可引用证据清单中的证据编号。没有证据支持时留空引用并明确列出待核查内容。",
			"不要把假设写成事实，不要把未经验证的流出原因写成结论。",
			"规格、实测和数量须逐字使用案件字段原值。不要重新计算公差边界、差值或百分比。",
			"分别考虑发生原因和流出原因。若资料不足，可少量提出待验证假设。",
			'仅返回 JSON，对象结构为 {"hypotheses":[{"title":"...","category":"occurrence 或 escape","rationale":"...","check":"...","counterCondition":"...","supportIds":[],"counterIds":[]}]}。',
			JSON.stringify({
				case: {
					title: current.title,
					customer: current.customer,
					part: current.part,
					description: current.description,
					spec: current.spec,
					measured: current.measured,
					quantity: current.quantity,
					stage: stageName(current.stage),
					validation: current.closure?.validation === true,
				},
				evidence: current.evidence
					.filter((item) => item.status === "confirmed")
					.map(({ id, title, kind, source, location, date, excerpt }) => ({
						id,
						title,
						kind,
						source,
						location,
						date,
						excerpt,
					})),
			}),
		].join("\n\n");
		const submission = service.submit(ownerId, temporary.sessionId, { requestId: randomUUID(), message: prompt });
		if (!submission.done) throw new AppError("MODEL_UNAVAILABLE", 503);
		const result = await submission.done;
		if (result.status !== "succeeded") throw new AppError(result.errorCode ?? "MODEL_UNAVAILABLE", 503);
		const hypotheses = parseAnalysis(result.reply, current);
		// 保留原报告及人工判断，自动分析仅补入新的调查方向。
		const additions = hypotheses.filter((item) => !current.hypotheses.some((saved) => saved.id === item.id));
		if (!additions.length) return current;
		return cases.update(ownerId, caseId, {
			updatedAt: current.updatedAt,
			hypotheses: [...current.hypotheses, ...additions],
		});
	} finally {
		await service.delete(ownerId, temporary.sessionId);
	}
}
async function body(request: IncomingMessage, maxBytes = 70000): Promise<Record<string, unknown>> {
	// 接收正文时累加大小，防止无界缓存；最终仍由业务服务校验字段。
	if (!request.headers["content-type"]?.startsWith("application/json")) throw new AppError("INVALID_INPUT", 400);
	const contentLength = Number(request.headers["content-length"] ?? 0);
	if (Number.isSafeInteger(contentLength) && contentLength > maxBytes) throw new AppError("INVALID_INPUT", 413);
	const parts: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		size += chunk.length;
		if (size > maxBytes) throw new AppError("INVALID_INPUT", 413);
		parts.push(Buffer.from(chunk));
	}
	try {
		const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
		if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
		return value as Record<string, unknown>;
	} catch {
		throw new AppError("INVALID_INPUT", 400);
	}
}
async function optionalBody(request: IncomingMessage, maxBytes = 70000): Promise<Record<string, unknown>> {
	const contentLength = request.headers["content-length"];
	if (contentLength === "0") return {};
	if (contentLength === undefined && request.headers["transfer-encoding"] === undefined) return {};
	return body(request, maxBytes);
}
export function createHttpServer(service: AgentService, dataDir: string, cases = new CaseStore(dataDir)) {
	const identity = createIdentity(dataDir);
	const staticRoot = resolve(repositoryRoot, "web-ui");
	const reviews = new ReviewStore(dataDir);
	// 首次打开独立工作区时在内存中打包，所有会话只共享前端代码。
	const entries = new Map([
		["/cases/graph.js", "cases/graph.jsx"],
		["/reviews/workbench.js", "reviews/Workbench.jsx"],
	]);
	const bundles = new Map<string, Promise<Uint8Array>>();
	async function bundle(entry: string) {
		const { build } = await import("esbuild");
		const result = await build({
			entryPoints: [resolve(staticRoot, entry)],
			bundle: true,
			format: "esm",
			minify: true,
			write: false,
		});
		return result.outputFiles[0].contents;
	}
	const handler = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
		response.setHeader("X-Content-Type-Options", "nosniff");
		response.setHeader("Referrer-Policy", "same-origin");
		if (request.method !== "GET" && request.method !== "HEAD") checkOrigin(request);
		const url = new URL(request.url ?? "/", "http://localhost");
		if (!url.pathname.startsWith("/api/")) {
			// 仅公开 web-ui 下的文件，解析后的绝对路径必须仍位于静态根目录内。
			if (request.method !== "GET" && request.method !== "HEAD") throw new AppError("NOT_FOUND", 404);
			const entry = entries.get(url.pathname);
			if (entry) {
				let pending = bundles.get(entry);
				if (!pending) {
					pending = bundle(entry).catch((error) => {
						bundles.delete(entry);
						throw error;
					});
					bundles.set(entry, pending);
				}
				const code = await pending;
				response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
				response.end(request.method === "HEAD" ? undefined : code);
				return;
			}
			const publicPath =
				url.pathname === "/cases" || url.pathname === "/cases/"
					? "/cases/index.html"
					: /^\/reviews\/?$/.test(url.pathname)
						? "/reviews/index.html"
						: decodeURIComponent(url.pathname);
			const path = resolve(staticRoot, `.${publicPath === "/" ? "/index.html" : publicPath}`);
			if (!path.startsWith(`${staticRoot}${sep}`)) throw new AppError("NOT_FOUND", 404);
			let stat: Stats;
			try {
				stat = statSync(path);
			} catch {
				throw new AppError("NOT_FOUND", 404);
			}
			if (!stat.isFile()) throw new AppError("NOT_FOUND", 404);
			const types: Record<string, string> = {
				".html": "text/html; charset=utf-8",
				".js": "text/javascript; charset=utf-8",
				".css": "text/css; charset=utf-8",
				".svg": "image/svg+xml",
				".png": "image/png",
			};
			response.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
			if (request.method === "HEAD") response.end();
			else
				createReadStream(path)
					.on("error", () => response.destroy())
					.pipe(response);
			return;
		}
		// 语音识别 Key 只从服务端环境变量下发，避免密钥写进前端源码。
		if (url.pathname === "/api/voice-config" && request.method === "GET") {
			json(response, 200, { apiKey: process.env.VOICE_API_KEY ?? "" });
			return;
		}
		const ownerId = identity(request, response);
		// ownerId 只能取自服务器验证的 Cookie，忽略请求正文中的身份声明。
		const parts = url.pathname.split("/").filter(Boolean);
		if (parts[1] === "reviews") {
			if (parts.length === 2 && request.method === "GET") {
				json(response, 200, reviews.list(ownerId));
				return;
			}
			if (parts.length === 2 && request.method === "POST") {
				json(response, 201, reviews.create(ownerId, await body(request)));
				return;
			}
			if (parts.length === 3 && request.method === "PATCH") {
				json(response, 200, reviews.update(ownerId, parts[2], await body(request, 4 * 1024 * 1024)));
				return;
			}
			if (parts.length === 3 && request.method === "DELETE") {
				reviews.remove(ownerId, parts[2], (await body(request)).revision);
				json(response, 200, { ok: true });
				return;
			}
			// 上传和智能审查共用任务身份及版本校验，正文仍由服务端解析。
			if (parts.length === 4 && request.method === "POST") {
				const input = await body(request, parts[3] === "upload" ? 12 * 1024 * 1024 : 70000);
				json(response, 200, await reviewAction(service, reviews, ownerId, parts[2], parts[3], input));
				return;
			}
			throw new AppError("NOT_FOUND", 404);
		}
		if (parts[1] === "cases") {
			if (parts.length === 2 && request.method === "GET") {
				json(response, 200, cases.ensureInitialCases(ownerId, resolve(repositoryRoot, "..", "客诉报告")));
				return;
			}
			if (parts.length === 2 && request.method === "POST") {
				json(response, 201, cases.create(ownerId, await body(request)));
				return;
			}
			const caseId = parts[2];
			if (!caseId) throw new AppError("CASE_NOT_FOUND", 404);
			// 只从当前用户、当前案件的原件取图，客户端不能指定本地路径或外部地址。
			const loadImage = (image: ReportImage) => {
				const attachment = cases.attachmentBytes(ownerId, caseId, image.attachmentId);
				const media = readPptxPageMedia(attachment.bytes, image.page, image.name);
				if (!media) throw new AppError("ATTACHMENT_NOT_FOUND", 404, "报告图片不存在，请重新选择原件图片");
				return Buffer.from(media.bytes);
			};
			if (parts.length === 4 && parts[3] === "report-draft" && request.method === "POST") {
				json(
					response,
					200,
					await writeReportDraft(service, ownerId, cases.get(ownerId, caseId), await body(request)),
				);
				return;
			}
			if (parts.length === 4 && parts[3] === "reports" && request.method === "POST") {
				const current = cases.get(ownerId, caseId);
				const input = await body(request, 512 * 1024);
				if (input.updatedAt !== current.updatedAt)
					throw new AppError("INVALID_INPUT", 409, "案件已更新，请刷新后核对报告");
				const { title, reportType, sections, sources, internalNotes } = input;
				if (
					typeof reportType !== "string" ||
					!["initial", "analysis", "8d"].includes(reportType) ||
					!Array.isArray(sections) ||
					sections.length !== (reportType === "initial" ? 4 : reportType === "analysis" ? 5 : 8)
				)
					throw new AppError("INVALID_INPUT", 400, "报告类型与章节不匹配");
				const images = sections.flatMap((section) => section?.images ?? []);
				if (images.length > 12) throw new AppError("INVALID_INPUT", 400, "每份报告最多使用 12 张图片");
				for (const image of images) {
					if (
						!image ||
						typeof image.attachmentId !== "string" ||
						!Number.isSafeInteger(image.page) ||
						typeof image.name !== "string"
					)
						throw new AppError("INVALID_INPUT", 400, "请检查图片来源");
					loadImage(image);
				}
				const { number, customer, part, customerPart, batch, stage, closure, measured, spec, quantity } = current;
				const report = {
					id: randomUUID(),
					createdAt: new Date().toISOString(),
					title,
					reportType,
					sections,
					sources,
					internalNotes,
					status: "已保存",
					caseSnapshot: {
						number,
						customer,
						part,
						customerPart,
						batch,
						stage,
						closure,
						measured,
						spec,
						quantity,
						title: current.title,
					},
				};
				json(
					response,
					201,
					cases.update(ownerId, caseId, { updatedAt: current.updatedAt, reports: [...current.reports, report] }),
				);
				return;
			}
			if (parts.length === 4 && parts[3] === "query" && request.method === "POST") {
				const record = cases.get(ownerId, caseId);
				json(response, 200, searchCaseAttachments(record, { ...(await body(request)), scope: "case" }));
				return;
			}
			if (
				parts.length === 6 &&
				parts[3] === "attachments" &&
				parts[5] === "page-media" &&
				request.method === "GET"
			) {
				const page = Number(url.searchParams.get("page"));
				if (!Number.isSafeInteger(page) || page < 1 || page > 1000)
					throw new AppError("INVALID_INPUT", 400, "报告页码无效");
				const attachment = cases.attachmentBytes(ownerId, caseId, parts[4]!);
				json(response, 200, { page, images: listPptxPageMedia(attachment.bytes, page) });
				return;
			}
			if (
				parts.length === 7 &&
				parts[3] === "attachments" &&
				parts[5] === "page-media" &&
				request.method === "GET"
			) {
				const page = Number(url.searchParams.get("page"));
				if (!Number.isSafeInteger(page) || page < 1 || page > 1000)
					throw new AppError("INVALID_INPUT", 400, "报告页码无效");
				const attachment = cases.attachmentBytes(ownerId, caseId, parts[4]!);
				const media = readPptxPageMedia(attachment.bytes, page, parts[6]!);
				if (!media) throw new AppError("ATTACHMENT_NOT_FOUND", 404);
				response.writeHead(200, {
					"Content-Type": media.type,
					"Content-Length": media.bytes.byteLength,
					"Cache-Control": "private, no-store",
				});
				response.end(media.bytes);
				return;
			}
			if (parts.length === 3 && request.method === "GET") {
				json(response, 200, cases.get(ownerId, caseId));
				return;
			}
			if (parts.length === 7 && parts[3] === "reports" && parts[5] === "exports" && request.method === "GET") {
				const exported = cases.reportExportBytes(ownerId, caseId, parts[4]!, parts[6]!);
				response.writeHead(200, {
					"Content-Type":
						exported.format === "pdf"
							? "application/pdf"
							: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
					"Content-Length": exported.bytes.byteLength,
					"Content-Disposition": `attachment; filename="report.${exported.format}"; filename*=UTF-8''${encodeURIComponent(exported.fileName)}`,
					"Cache-Control": "private, no-store",
				});
				response.end(exported.bytes);
				return;
			}
			if (parts.length === 6 && parts[3] === "reports" && parts[5] === "export" && request.method === "GET") {
				const format = url.searchParams.get("format");
				if (format !== "pdf" && format !== "pptx")
					throw new AppError("INVALID_INPUT", 400, "请选择 PDF 或 PPTX 格式");
				const current = cases.get(ownerId, caseId);
				const report = current.reports.find((item) => item.id === parts[4]);
				if (!report) throw new AppError("REPORT_NOT_FOUND", 404);
				const bytes =
					format === "pdf"
						? await createPdfReport(
								report,
								current,
								{
									hideInternal: url.searchParams.get("hideInternal") === "true",
								},
								loadImage,
							)
						: await createPptxReport(report, loadImage);
				const exportEntry = cases.saveReportExport(ownerId, caseId, report.id, format, bytes);
				response.writeHead(200, {
					"Content-Type":
						format === "pdf"
							? "application/pdf"
							: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
					"Content-Length": bytes.byteLength,
					"Content-Disposition": `attachment; filename="report.${format}"; filename*=UTF-8''${encodeURIComponent(exportEntry.fileName)}`,
					"Cache-Control": "private, no-store",
				});
				response.end(bytes);
				return;
			}
			if (parts.length === 3 && request.method === "PATCH") {
				json(response, 200, cases.update(ownerId, caseId, await body(request)));
				return;
			}
			if (parts.length === 3 && request.method === "DELETE") {
				cases.remove(ownerId, caseId);
				json(response, 200, { id: caseId, deleted: true });
				return;
			}
			if (parts.length === 4 && parts[3] === "analyze" && request.method === "POST") {
				json(response, 200, await analyzeCase(service, cases, ownerId, caseId));
				return;
			}
			if (parts.length === 4 && parts[3] === "hypotheses" && request.method === "POST") {
				json(response, 201, service.saveCaseHypothesis(ownerId, caseId, await body(request)));
				return;
			}
			if (parts.length === 4 && parts[3] === "attachments" && request.method === "POST") {
				// 附件正文使用单独上限，允许 8MB 文件编码后的 JSON 请求通过。
				json(response, 201, cases.saveAttachment(ownerId, caseId, await body(request, 12 * 1024 * 1024)));
				return;
			}
			if (parts.length === 5 && parts[3] === "attachments" && request.method === "GET") {
				const attachment = cases.attachmentBytes(ownerId, caseId, parts[4]!);
				const safeName = attachment.name.replace(/[\r\n"\\]/g, "_");
				const encodedName = encodeURIComponent(safeName).replace(
					/[!'()*]/g,
					(character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
				);
				response.writeHead(200, {
					"Content-Type": attachment.type,
					"Content-Length": attachment.bytes.byteLength,
					"Content-Disposition": `inline; filename="attachment"; filename*=UTF-8''${encodedName}`,
					"Cache-Control": "private, no-store",
				});
				response.end(attachment.bytes);
				return;
			}
			throw new AppError("NOT_FOUND", 404);
		}
		if (parts[1] !== "sessions") throw new AppError("NOT_FOUND", 404);
		const limit = Number(url.searchParams.get("limit") ?? 50);
		if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new AppError("INVALID_INPUT", 400);
		if (parts.length === 2) {
			if (request.method === "POST") {
				json(response, 201, service.create(ownerId, (await optionalBody(request)).caseId));
				return;
			}
			if (request.method === "GET") {
				json(response, 200, service.list(ownerId, url.searchParams.get("before") ?? undefined, limit));
				return;
			}
		}
		const sessionId = parts[2];
		if (parts.length === 5 && parts[3] === "evidence" && request.method === "GET") {
			json(response, 200, service.getEvidence(ownerId, sessionId!, parts[4]!));
			return;
		}
		if (parts.length === 3) {
			if (request.method === "GET") {
				json(response, 200, service.get(ownerId, sessionId));
				return;
			}
			if (request.method === "PATCH") {
				const input = await body(request);
				json(response, 200, service.rename(ownerId, sessionId, input.title));
				return;
			}
			if (request.method === "DELETE") {
				json(response, 200, await service.delete(ownerId, sessionId));
				return;
			}
		}
		if (parts.length === 4 && parts[3] === "messages") {
			if (request.method === "GET") {
				json(
					response,
					200,
					service.messages(ownerId, sessionId, url.searchParams.get("before") ?? undefined, limit),
				);
				return;
			}
			if (request.method === "POST") {
				const input = await body(request, 12 * 1024 * 1024);
				const submission = service.submit(ownerId, sessionId, {
					requestId: input.requestId,
					message: input.message,
					capability: input.capability,
					process: input.process,
					attachments: input.attachments,
				});
				if (submission.duplicate) {
					// 相同请求只返回已有状态，即使客户端期望 SSE 也不重复启动生成。
					json(response, isTerminal(submission.result.status) ? 200 : 202, {
						...submission.result,
						statusUrl: `/api/sessions/${sessionId}/requests/${submission.result.requestId}`,
					});
					return;
				}
				if (request.headers.accept?.includes("text/event-stream")) {
					// 先订阅再启动，避免漏掉同步产生的首个事件；断开流仅移除订阅。
					const stream = eventStream(response);
					const unsubscribe = submission.subscribe!((event) => {
						stream.send(event);
						if (event.type === "request_finished") stream.close();
					});
					response.once("close", unsubscribe);
					submission.start!();
				} else {
					// 普通 JSON 调用也等待同一个执行结果，不创建另一套模型执行流程。
					submission.start!();
					const result = await submission.done!;
					json(response, result.errorCode === "MODEL_UNAVAILABLE" ? 503 : 200, result);
				}
				return;
			}
		}
		if (parts[3] === "requests" && parts.length === 5 && request.method === "GET") {
			json(response, 200, service.request(ownerId, sessionId, parts[4]));
			return;
		}
		if (parts[3] === "requests" && parts[5] === "cancel" && parts.length === 6 && request.method === "POST") {
			json(response, 200, await service.cancel(ownerId, sessionId, parts[4]));
			return;
		}
		throw new AppError("NOT_FOUND", 404);
	};
	const server = createServer((request, response) => {
		void handler(request, response).catch((error: unknown) => {
			// 已开始 SSE 后不能再写 JSON 错误头，关闭连接让客户端查询请求状态。
			if (response.headersSent) {
				response.destroy();
				return;
			}
			json(response, error instanceof AppError ? error.status : 500, {
				error: {
					code: error instanceof AppError ? error.code : "INTERNAL_ERROR",
					message: error instanceof AppError ? error.message : "服务处理失败",
				},
			});
		});
	});
	server.requestTimeout = 30000;
	return server;
}
