import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AppError } from "../contracts/protocol.ts";

const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 1_000_000;
// Python 以 ASCII 转义传输中文 JSON，字节上限需高于最终的一百万字字符上限。
const MAX_PARSER_OUTPUT_BYTES = 8 * 1024 * 1024;
const PARSER_TIMEOUT_MS = 20_000;
const parserScript = fileURLToPath(new URL("./document_parser.py", import.meta.url));

type DocumentFormat = "txt" | "md" | "csv" | "docx" | "xlsx" | "pdf" | "image";

interface ParserSuccess {
	ok: true;
	text: string;
	warnings?: string[];
}

interface ParserFailure {
	ok: false;
	code: string;
	status: number;
	message: string;
}

type ParserResponse = ParserSuccess | ParserFailure;

/** 提取规格资料的可检索文本；所有输出都保留文件、页码、表名或行号出处。 */
export async function extractReviewDocument(name: string, bytes: Buffer): Promise<string> {
	if (typeof name !== "string" || !name.trim()) throw new AppError("INVALID_INPUT", 400, "文档名称不能为空");
	if (!Buffer.isBuffer(bytes)) throw new AppError("INVALID_INPUT", 400, "文档内容必须是二进制数据");
	if (!bytes.length) throw new AppError("REVIEW_DOCUMENT_EMPTY", 422, "文档内容为空");
	if (bytes.length > MAX_DOCUMENT_BYTES) {
		throw new AppError("REVIEW_DOCUMENT_TOO_LARGE", 413, "文档超过 16 MB 大小限制");
	}

	const displayName = safeDisplayName(name);
	const format = detectFormat(displayName, bytes);
	if (!format) {
		throw new AppError("REVIEW_DOCUMENT_UNSUPPORTED", 415, "仅支持 TXT、MD、CSV、DOCX、XLSX 和文本 PDF");
	}
	if (format === "txt" || format === "md") return formatPlainText(displayName, bytes);
	if (format === "csv") return formatCsv(displayName, decodeText(bytes));

	const parsed = await runPythonParser(format, displayName, bytes);
	if (!parsed.ok) throw new AppError(parsed.code, parsed.status, parsed.message);
	const output = [parsed.text, ...(parsed.warnings ?? [])].filter((part) => part.trim()).join("\n");
	return ensureOutput(output);
}

function safeDisplayName(name: string): string {
	const displayName = name.trim().split(/[\\/]/).pop()?.trim() ?? "";
	if (!displayName || displayName.length > 255) throw new AppError("INVALID_INPUT", 400, "文档名称长度不合法");
	return displayName;
}

function detectFormat(name: string, bytes: Buffer): DocumentFormat | undefined {
	const extension = name.match(/\.([A-Za-z0-9]+)$/)?.[1]?.toLowerCase();
	switch (extension) {
		case "txt":
			return "txt";
		case "md":
		case "markdown":
			return "md";
		case "csv":
		case "tsv":
			return "csv";
		case "docx":
			return "docx";
		case "xlsx":
			return "xlsx";
		case "pdf":
			return "pdf";
		case "png":
		case "jpg":
		case "jpeg":
		case "bmp":
		case "gif":
		case "tif":
		case "tiff":
		case "webp":
			return "image";
		default:
			break;
	}
	if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "pdf";
	return undefined;
}

function decodeText(bytes: Buffer): string {
	const candidates: Array<[string, Uint8Array]> = [
		["utf-8", bytes],
		["utf-16le", bytes],
		["utf-16be", bytes],
		["gb18030", bytes],
	];
	let best = "";
	let bestScore = Number.POSITIVE_INFINITY;
	for (const [encoding, source] of candidates) {
		try {
			const text = new TextDecoder(encoding).decode(source).replace(/^\uFEFF/, "");
			const replacementCount = (text.match(/\uFFFD/g) ?? []).length;
			const nulCount = (text.match(/\u0000/g) ?? []).length;
			const score = replacementCount * 10 + nulCount;
			if (score < bestScore) {
				best = text;
				bestScore = score;
			}
		} catch {
			// 当前 Node 不支持某个编码时，继续使用其它内置编码尝试。
		}
	}
	return best.replace(/\u0000/g, "").replace(/\r\n?/g, "\n");
}

function formatPlainText(name: string, bytes: Buffer): string {
	const lines = decodeText(bytes).split("\n");
	const output = [`【文件：${name}】`];
	for (const [index, line] of lines.entries()) {
		const value = cleanCell(line);
		if (value) output.push(`【第 ${index + 1} 行】${value}`);
	}
	if (output.length === 1) throw new AppError("REVIEW_DOCUMENT_EMPTY", 422, "文档中没有可提取的文字");
	return ensureOutput(output.join("\n"));
}

interface DelimitedRow {
	line: number;
	values: string[];
}

function formatCsv(name: string, source: string): string {
	const delimiter = detectDelimiter(source);
	const rows = parseDelimitedRows(source, delimiter);
	const output = [`【表：${name}】`];
	for (const row of rows) {
		const values = row.values.map(cleanCell);
		if (values.some(Boolean)) output.push(`【表：${name}，第 ${row.line} 行】${values.join(" | ")}`);
	}
	if (output.length === 1) throw new AppError("REVIEW_DOCUMENT_EMPTY", 422, "CSV 中没有可提取的文字");
	return ensureOutput(output.join("\n"));
}

function detectDelimiter(source: string): string {
	const firstLine = source.split("\n", 1)[0] ?? "";
	const candidates = [",", "\t", ";"];
	return candidates.reduce((best, candidate) =>
		firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best,
	);
}

// 按 CSV 引号规则拆分，保留每条记录的真实起始行号，避免逗号或换行造成出处错位。
function parseDelimitedRows(source: string, delimiter: string): DelimitedRow[] {
	const rows: DelimitedRow[] = [];
	let values: string[] = [];
	let value = "";
	let quoted = false;
	let line = 1;
	let rowStart = 1;
	for (let index = 0; index < source.length; index++) {
		const character = source[index]!;
		if (character === '"') {
			if (quoted && source[index + 1] === '"') {
				value += '"';
				index++;
			} else quoted = !quoted;
		} else if (character === delimiter && !quoted) {
			values.push(value);
			value = "";
		} else if (character === "\n" && !quoted) {
			values.push(value);
			rows.push({ line: rowStart, values });
			values = [];
			value = "";
			line++;
			rowStart = line;
		} else {
			if (character !== "\r") value += character;
			if (character === "\n") line++;
		}
	}
	if (value || values.length) {
		values.push(value);
		rows.push({ line: rowStart, values });
	}
	return rows;
}

function cleanCell(value: string): string {
	return value
		.replace(/[\t\r\n]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 8000);
}

function ensureOutput(value: string): string {
	const output = value.replace(/\r\n?/g, "\n").trim();
	if (!output || output === "【文件：】" || output === "【表：】") {
		throw new AppError("REVIEW_DOCUMENT_EMPTY", 422, "文档中没有可提取的文字");
	}
	if (Array.from(output).length > MAX_OUTPUT_CHARS) {
		throw new AppError("REVIEW_DOCUMENT_OUTPUT_TOO_LARGE", 413, "文档解析结果超过 100 万字限制");
	}
	return output;
}

function runPythonParser(format: DocumentFormat, name: string, bytes: Buffer): Promise<ParserResponse> {
	return new Promise((resolve, reject) => {
		let settled = false;
		let outputBytes = 0;
		const chunks: Buffer[] = [];
		const child = spawn("python", [parserScript, format, name], {
			cwd: fileURLToPath(new URL(".", import.meta.url)),
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		const timer = setTimeout(() => {
			child.kill();
			fail(new AppError("REVIEW_DOCUMENT_PARSE_TIMEOUT", 504, "文档解析超时，请缩小文件或重试"));
		}, PARSER_TIMEOUT_MS);

		function fail(error: AppError): void {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			reject(error);
		}

		child.on("error", (error: NodeJS.ErrnoException) => {
			fail(
				new AppError(
					error.code === "ENOENT" ? "REVIEW_DOCUMENT_PARSER_UNAVAILABLE" : "REVIEW_DOCUMENT_PARSE_FAILED",
					error.code === "ENOENT" ? 503 : 422,
					error.code === "ENOENT"
						? "当前运行环境没有可用的 Python 文档解析器"
						: "文档解析进程启动失败，请稍后重试",
				),
			);
		});
		child.stdout?.on("data", (chunk: Buffer) => {
			outputBytes += chunk.byteLength;
			if (outputBytes > MAX_PARSER_OUTPUT_BYTES) {
				child.kill();
				fail(new AppError("REVIEW_DOCUMENT_OUTPUT_TOO_LARGE", 413, "文档解析结果超过资源限制"));
				return;
			}
			chunks.push(Buffer.from(chunk));
		});
		child.on("close", (code) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (code !== 0) {
				reject(new AppError("REVIEW_DOCUMENT_PARSE_FAILED", 422, "文档无法解析，请检查文件是否损坏或受密码保护"));
				return;
			}
			const response = parseParserResponse(Buffer.concat(chunks).toString("utf8"));
			if (!response) {
				reject(new AppError("REVIEW_DOCUMENT_PARSE_FAILED", 422, "文档解析器未返回有效结果"));
				return;
			}
			resolve(response);
		});
		child.stdin?.on("error", () => {
			fail(new AppError("REVIEW_DOCUMENT_PARSE_FAILED", 422, "文档内容发送失败，请重试"));
		});
		child.stdin?.end(bytes);
	});
}

function parseParserResponse(value: string): ParserResponse | undefined {
	try {
		const raw: unknown = JSON.parse(value);
		if (!raw || typeof raw !== "object") return undefined;
		const record = raw as Record<string, unknown>;
		if (record.ok === true && typeof record.text === "string") {
			const warnings = Array.isArray(record.warnings)
				? record.warnings.filter((item): item is string => typeof item === "string")
				: undefined;
			return { ok: true, text: record.text, warnings };
		}
		if (
			record.ok === false &&
			typeof record.code === "string" &&
			typeof record.status === "number" &&
			Number.isSafeInteger(record.status) &&
			typeof record.message === "string"
		) {
			return { ok: false, code: record.code, status: record.status, message: record.message };
		}
	} catch {
		return undefined;
	}
	return undefined;
}
