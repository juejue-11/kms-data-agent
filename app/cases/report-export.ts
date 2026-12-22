import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { chromium } from "playwright";
import PptxGenJS from "pptxgenjs";
import { reportPaper } from "../../web-ui/cases/js/panels.js";
import { AppError } from "../contracts/protocol.ts";
import type { CaseReport, CaseReportSection, ComplaintCase, ReportImage } from "./types.ts";

type ReportType = NonNullable<CaseReport["reportType"]>;
export type ReportImageLoader = (image: ReportImage) => Buffer;

interface ExportSlide {
	background: { color: string };
	addText(text: string, options: Record<string, unknown>): void;
	addShape(shape: string, options: Record<string, unknown>): void;
	addImage(options: Record<string, unknown>): void;
}

interface ExportPresentation {
	layout: string;
	author: string;
	company: string;
	subject: string;
	title: string;
	theme: Record<string, string>;
	ShapeType: { line: string };
	addSlide(): ExportSlide;
	write(options: { outputType: "nodebuffer" }): Promise<Uint8Array>;
}

interface LoadedReportImage {
	image: ReportImage;
	bytes: Buffer;
	dataUri: string;
}

const reportStyles = [
	readFileSync(new URL("../../web-ui/cases/cases.css", import.meta.url), "utf8"),
	readFileSync(new URL("../../web-ui/cases/panels.css", import.meta.url), "utf8"),
].join("\n");
// 服务内复用浏览器实例，避免每次预览和导出都重新启动 Edge。
let reportBrowserPromise: Promise<Browser> | undefined;

function getReportBrowser(): Promise<Browser> {
	if (!reportBrowserPromise) {
		let launching: Promise<Browser>;
		const channel = process.env.PCB_REPORT_BROWSER_CHANNEL || (process.platform === "win32" ? "msedge" : undefined);
		const browserPath = process.env.PCB_REPORT_BROWSER;
		launching = chromium
			.launch({
				headless: true,
				...(browserPath ? { executablePath: browserPath } : channel ? { channel } : {}),
			})
			.then((browser) => {
				browser.on("disconnected", () => {
					if (reportBrowserPromise === launching) reportBrowserPromise = undefined;
				});
				return browser;
			})
			.catch(() => {
				if (reportBrowserPromise === launching) reportBrowserPromise = undefined;
				throw new AppError("REPORT_BROWSER_UNAVAILABLE", 503, "PDF 导出暂不可用，请检查系统浏览器配置后重试");
			});
		reportBrowserPromise = launching;
	}
	return reportBrowserPromise;
}

export async function closeReportBrowser(): Promise<void> {
	const browserPromise = reportBrowserPromise;
	reportBrowserPromise = undefined;
	const browser = await browserPromise?.catch(() => undefined);
	await browser?.close();
}

function snapshotLine(report: CaseReport): string {
	const snapshot = report.caseSnapshot || {};
	return [snapshot.number, snapshot.customer, snapshot.part, snapshot.customerPart, snapshot.batch]
		.filter((value): value is string => typeof value === "string" && Boolean(value))
		.join("  |  ");
}

function recordSnapshotLine(record: ComplaintCase): string {
	return [record.customer, record.part, record.customerPart, record.batch]
		.filter((value): value is string => typeof value === "string" && Boolean(value))
		.join("  |  ");
}

function reportTypeOf(report: CaseReport): ReportType | undefined {
	const value = report.reportType;
	return value === "initial" || value === "analysis" || value === "8d" ? value : undefined;
}

function reportImages(section: CaseReportSection): ReportImage[] {
	const images = section.images;
	return Array.isArray(images) ? images : [];
}

function reportSections(report: CaseReport): CaseReportSection[] {
	return Array.isArray(report.sections) ? report.sections : [];
}

function reportSources(report: CaseReport): CaseReport["sources"] {
	return Array.isArray(report.sources) ? report.sources : [];
}

function escapeHtml(value: unknown): string {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function reportTypeLabel(type: ReportType): string {
	if (type === "initial") return "初步回复";
	if (type === "analysis") return "质量分析报告";
	return "8D 报告";
}

function reportSectionMarker(type: ReportType, index: number): string {
	return type === "8d" ? `D${index + 1}` : `第 ${index + 1} 节`;
}

function documentTextHtml(value: string): string {
	const normalized = String(value || "")
		.replaceAll("\r\n", "\n")
		.trim();
	if (!normalized) return "";
	return normalized
		.split(/\n{2,}/)
		.map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
		.join("");
}

function imageMimeType(bytes: Buffer, name: string): "image/png" | "image/jpeg" {
	if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
		return "image/png";
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	return /\.jpe?g$/i.test(name) ? "image/jpeg" : "image/png";
}

function imageDataUri(bytes: Buffer, name: string): string {
	return `data:${imageMimeType(bytes, name)};base64,${bytes.toString("base64")}`;
}

function loadReportImages(report: CaseReport, loader?: ReportImageLoader): Map<ReportImage, LoadedReportImage> {
	const loaded = new Map<ReportImage, LoadedReportImage>();
	if (!loader) return loaded;
	for (const section of reportSections(report)) {
		for (const image of reportImages(section)) {
			const bytes = loader(image);
			if (!Buffer.isBuffer(bytes) || bytes.byteLength === 0) {
				throw new Error(`报告图片为空：${image.name || "未命名图片"}`);
			}
			loaded.set(image, { image, bytes, dataUri: imageDataUri(bytes, image.name) });
		}
	}
	return loaded;
}

function imageSourceLabel(image: ReportImage): string {
	const name = image.name || "原始图片";
	return image.page > 0 ? `${name} · 第 ${image.page} 页` : name;
}

function documentImageFigure(image: ReportImage, dataUri?: string): string {
	const caption = image.caption ? `<span>${escapeHtml(image.caption)}</span>` : "";
	const source = `<small>原始图片：${escapeHtml(imageSourceLabel(image))}</small>`;
	const media = dataUri
		? `<img src="${dataUri}" alt="${escapeHtml(image.caption || image.name || "原始图片")}" />`
		: `<div class="document-image-missing">原始图片未加载</div>`;
	return `<figure class="document-figure">${media}<figcaption>${caption}${source}</figcaption></figure>`;
}

function reportHtml(report: CaseReport, record: ComplaintCase, hideInternal: boolean): string {
	return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${reportStyles}</style><style>
		@page { size: A4; margin: 12mm; }
		:root { color-scheme: light; }
		html, body { margin: 0; background: #fff; color: #213342; font-family: "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
		.report-paper { width: 100%; max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; }
		.paper-facts, .paper-grid-2, .paper-block, .paper-flow-row { break-inside: avoid-page; }
		@media print {
			body { width: auto; }
			.paper-facts { grid-template-columns: repeat(4, minmax(0, 1fr)); }
			.paper-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		}
	</style></head><body>${reportPaper(record, report, { hideInternal })}</body></html>`;
}

function typedReportHtml(
	report: CaseReport,
	record: ComplaintCase,
	type: ReportType,
	hideInternal: boolean,
	loadedImages: Map<ReportImage, LoadedReportImage>,
): string {
	const title = escapeHtml(report.title || "客诉报告");
	const snapshot = escapeHtml(snapshotLine(report) || recordSnapshotLine(record));
	const sections = reportSections(report)
		.map((section, index) => {
			const body = documentTextHtml(section.text);
			const images = reportImages(section)
				.map((image) => documentImageFigure(image, loadedImages.get(image)?.dataUri))
				.join("");
			return `<section class="document-section"><div class="document-section-head"><span class="document-section-marker">${escapeHtml(reportSectionMarker(type, index))}</span><h2>${escapeHtml(section.title)}</h2></div><div class="document-body">${body}</div>${images}</section>`;
		})
		.join("");
	const sources = reportSources(report);
	const sourceHtml = sources.length
		? `<section class="document-sources"><h2>引用证据</h2><ol>${sources
				.map(
					(source) =>
						`<li><strong>${escapeHtml(source.title)}</strong><span>${escapeHtml(source.source.replace(/^[a-f0-9]{32}\.pptx$/i, "原始客诉报告"))} · ${escapeHtml(source.location)}</span></li>`,
				)
				.join("")}</ol></section>`
		: "";
	const internalNotes = hideInternal ? [] : Array.isArray(report.internalNotes) ? report.internalNotes : [];
	const internalHtml = internalNotes.length
		? `<aside class="document-internal"><strong>内部核对提示</strong><ul>${internalNotes
				.map((note) => `<li>${escapeHtml(note)}</li>`)
				.join("")}</ul></aside>`
		: "";
	return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
		@page { size: A4; margin: 14mm 15mm 16mm; }
		:root { color-scheme: light; }
		html, body { margin: 0; background: #fff; color: #203441; font-family: "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
		.document-shell { width: 100%; max-width: none; margin: 0; }
		.document-header { padding: 1mm 0 7mm; border-bottom: 2px solid #1f7778; }
		.document-kicker { color: #1f7778; font-size: 10pt; letter-spacing: .08em; font-weight: 700; }
		.document-title { margin: 3mm 0 2mm; color: #173548; font-size: 25pt; line-height: 1.25; font-weight: 700; overflow-wrap: anywhere; }
		.document-meta { display: flex; justify-content: space-between; gap: 8mm; color: #5b6e79; font-size: 9.5pt; line-height: 1.5; }
		.document-meta span { overflow-wrap: anywhere; }
		.document-section { padding: 8mm 0 2mm; border-bottom: 1px solid #d6e0e4; break-inside: auto; }
		.document-section-head { display: flex; align-items: baseline; gap: 4mm; margin-bottom: 3mm; break-after: avoid; }
		.document-section-marker { flex: 0 0 auto; color: #1f7778; font-size: 10pt; font-weight: 700; letter-spacing: .06em; }
		.document-section h2, .document-sources h2 { margin: 0; color: #173548; font-size: 16pt; line-height: 1.35; break-after: avoid; overflow-wrap: anywhere; }
		.document-body { color: #263d49; font-size: 11pt; line-height: 1.75; overflow-wrap: anywhere; word-break: break-word; }
		.document-body p { margin: 0 0 4mm; orphans: 3; widows: 3; }
		.document-body p:last-child { margin-bottom: 0; }
		.document-figure { margin: 6mm 0 2mm; text-align: center; break-inside: avoid; }
		.document-figure img { display: block; max-width: 100%; max-height: 205mm; width: auto; height: auto; margin: 0 auto; object-fit: contain; }
		.document-figure figcaption { margin-top: 2mm; color: #516974; text-align: left; font-size: 9pt; line-height: 1.5; overflow-wrap: anywhere; }
		.document-figure figcaption span, .document-figure figcaption small { display: block; }
		.document-figure figcaption small { margin-top: 1mm; color: #70828b; }
		.document-image-missing { min-height: 30mm; display: flex; align-items: center; justify-content: center; border: 1px dashed #aabcc4; color: #70828b; font-size: 10pt; }
		.document-sources { margin-top: 8mm; padding-top: 5mm; border-top: 2px solid #1f7778; break-inside: auto; }
		.document-sources ol { margin: 4mm 0 0; padding-left: 6mm; color: #263d49; font-size: 9.5pt; line-height: 1.6; }
		.document-sources li { padding-left: 1mm; margin-bottom: 2mm; break-inside: avoid; }
		.document-sources li strong, .document-sources li span { display: block; overflow-wrap: anywhere; }
		.document-sources li span { color: #5b6e79; }
		.document-internal { margin-top: 7mm; padding: 4mm 5mm; border-left: 3px solid #d08b35; background: #fff8eb; color: #684b21; font-size: 9.5pt; line-height: 1.6; break-inside: avoid; }
		.document-internal ul { margin: 2mm 0 0; padding-left: 5mm; }
		.document-foot { margin-top: 9mm; padding-top: 3mm; border-top: 1px solid #d6e0e4; color: #70828b; font-size: 8.5pt; }
	</style></head><body><main class="document-shell"><header class="document-header"><div class="document-kicker">满坤品质工程 · ${escapeHtml(reportTypeLabel(type))}</div><h1 class="document-title">${title}</h1><div class="document-meta"><span>${snapshot}</span><span>生成时间：${escapeHtml(new Date(report.createdAt).toLocaleString("zh-CN"))}</span></div></header>${sections}${sourceHtml}${internalHtml}</main></body></html>`;
}

async function createLegacyPdfReport(
	report: CaseReport,
	record: ComplaintCase,
	options: { hideInternal?: boolean },
): Promise<Buffer> {
	const browser = await getReportBrowser();
	const page = await browser.newPage();
	try {
		await page.setContent(reportHtml(report, record, options.hideInternal ?? false), { waitUntil: "load" });
		await page.waitForFunction("document.fonts.status === 'loaded'");
		const bytes = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
		return Buffer.from(bytes);
	} finally {
		await page.close();
	}
}

export async function createPdfReport(
	report: CaseReport,
	record: ComplaintCase,
	options: { hideInternal?: boolean } = {},
	imageLoader?: ReportImageLoader,
): Promise<Buffer> {
	const type = reportTypeOf(report);
	if (!type) return createLegacyPdfReport(report, record, options);
	const loadedImages = loadReportImages(report, imageLoader);
	const browser = await getReportBrowser();
	const page = await browser.newPage();
	try {
		await page.setContent(typedReportHtml(report, record, type, options.hideInternal ?? false, loadedImages), {
			waitUntil: "load",
		});
		await page.waitForFunction("document.fonts.status === 'loaded'");
		const bytes = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
		return Buffer.from(bytes);
	} finally {
		await page.close();
	}
}

function textUnitWidth(value: string): number {
	if (/\s/.test(value)) return 0.35;
	if (/[A-Za-z0-9]/.test(value)) return 0.58;
	return 1;
}

// PPTX 不提供可靠的跨版本自动分页，这里先按可视字符宽度拆行，再按页容量切片，保证正文不会被单页裁掉。
function wrapPptxLine(value: string, maxUnits: number): string[] {
	if (!value) return [""];
	const lines: string[] = [];
	let current = "";
	let currentUnits = 0;
	for (const character of Array.from(value)) {
		const width = textUnitWidth(character);
		if (current && currentUnits + width > maxUnits) {
			lines.push(current);
			current = character;
			currentUnits = width;
		} else {
			current += character;
			currentUnits += width;
		}
	}
	if (current || !lines.length) lines.push(current);
	return lines;
}

function splitPptxText(value: string, maxUnits = 65, maxLines = 17): string[] {
	const sourceLines = String(value || "")
		.replaceAll("\r\n", "\n")
		.split("\n");
	const chunks: string[] = [];
	let current: string[] = [];
	for (const sourceLine of sourceLines) {
		const wrapped = wrapPptxLine(sourceLine, maxUnits);
		if (current.length && current.length + wrapped.length > maxLines) {
			chunks.push(current.join("\n"));
			current = [];
		}
		// 单个超长段落也按行拆页，避免整段缩小到一张幻灯片。
		for (const line of wrapped) {
			if (current.length === maxLines) {
				chunks.push(current.join("\n"));
				current = [];
			}
			current.push(line);
		}
	}
	if (current.length) chunks.push(current.join("\n"));
	return chunks.filter((chunk) => chunk.length > 0);
}

function imageDimensions(bytes: Buffer): { width: number; height: number } | undefined {
	if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
		return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
	}
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
	let offset = 2;
	while (offset + 4 < bytes.length) {
		if (bytes[offset] !== 0xff) {
			offset += 1;
			continue;
		}
		const marker = bytes[offset + 1] ?? 0;
		offset += 2;
		if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
		const length = bytes.readUInt16BE(offset);
		if (length < 2 || offset + length > bytes.length) return undefined;
		const isFrame =
			(marker >= 0xc0 && marker <= 0xc3) ||
			(marker >= 0xc5 && marker <= 0xc7) ||
			(marker >= 0xc9 && marker <= 0xcb) ||
			(marker >= 0xcd && marker <= 0xcf);
		if (isFrame && offset + 7 < bytes.length) {
			return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
		}
		offset += length;
	}
	return undefined;
}

function containImage(bytes: Buffer, maxWidth: number, maxHeight: number): { width: number; height: number } {
	const dimensions = imageDimensions(bytes) || { width: 4, height: 3 };
	if (!dimensions.width || !dimensions.height) return { width: maxWidth, height: maxHeight };
	const scale = Math.min(maxWidth / dimensions.width, maxHeight / dimensions.height);
	return { width: dimensions.width * scale, height: dimensions.height * scale };
}

function addTypedPptxHeading(
	presentation: ExportPresentation,
	title: string,
	marker: string,
	continuation: boolean,
): ExportSlide {
	const slide = presentation.addSlide();
	slide.background = { color: "FFFFFF" };
	slide.addText(marker, {
		x: 0.65,
		y: 0.38,
		w: 1.05,
		h: 0.35,
		fontFace: "Microsoft YaHei",
		fontSize: 10,
		bold: true,
		color: "207A79",
	});
	slide.addText(title, {
		x: 1.55,
		y: 0.3,
		w: 10.7,
		h: 0.58,
		fontFace: "Microsoft YaHei",
		fontSize: 20,
		bold: true,
		color: "173548",
		fit: "shrink",
	});
	if (continuation) {
		slide.addText("续", {
			x: 12.1,
			y: 0.42,
			w: 0.5,
			h: 0.25,
			fontFace: "Microsoft YaHei",
			fontSize: 9,
			color: "6B7E88",
			align: "right",
		});
	}
	slide.addShape(presentation.ShapeType.line, {
		x: 0.65,
		y: 1.08,
		w: 12,
		h: 0,
		line: { color: "207A79", width: 1.5 },
	});
	return slide;
}

async function createTypedPptxReport(
	report: CaseReport,
	type: ReportType,
	imageLoader?: ReportImageLoader,
): Promise<Buffer> {
	const Presentation = PptxGenJS as unknown as { new (): ExportPresentation };
	const presentation = new Presentation();
	presentation.layout = "LAYOUT_WIDE";
	presentation.author = "满坤品质工程";
	presentation.company = "满坤品质工程";
	presentation.subject = reportTypeLabel(type);
	presentation.title = report.title;
	presentation.theme = {
		headFontFace: "Microsoft YaHei",
		bodyFontFace: "Microsoft YaHei",
		lang: "zh-CN",
	};

	const titleSlide = presentation.addSlide();
	titleSlide.background = { color: "F1F4F6" };
	titleSlide.addText(reportTypeLabel(type), {
		x: 0.85,
		y: 0.85,
		w: 11.5,
		h: 0.4,
		fontFace: "Microsoft YaHei",
		fontSize: 12,
		bold: true,
		color: "207A79",
	});
	titleSlide.addText(report.title, {
		x: 0.8,
		y: 1.35,
		w: 11.7,
		h: 1.35,
		fontFace: "Microsoft YaHei",
		fontSize: 28,
		bold: true,
		color: "173548",
		breakLine: false,
		fit: "shrink",
	});
	titleSlide.addText(snapshotLine(report) || "", {
		x: 0.85,
		y: 2.95,
		w: 11.5,
		h: 0.55,
		fontFace: "Microsoft YaHei",
		fontSize: 13,
		color: "5C6F7C",
		fit: "shrink",
	});
	titleSlide.addText(`生成时间：${new Date(report.createdAt).toLocaleString("zh-CN")}`, {
		x: 0.85,
		y: 3.45,
		w: 11,
		h: 0.35,
		fontFace: "Microsoft YaHei",
		fontSize: 10,
		color: "5C6F7C",
	});

	for (const [index, section] of reportSections(report).entries()) {
		const chunks = splitPptxText(section.text);
		const images = reportImages(section);
		if (!chunks.length && !images.length) {
			const slide = addTypedPptxHeading(presentation, section.title, reportSectionMarker(type, index), false);
			slide.addText("", {
				x: 0.85,
				y: 1.45,
				w: 11.7,
				h: 5.35,
				fontFace: "Microsoft YaHei",
				fontSize: 15,
				color: "213342",
				valign: "top",
				margin: 0.08,
			});
		}
		for (const [chunkIndex, chunk] of chunks.entries()) {
			const slide = addTypedPptxHeading(
				presentation,
				section.title,
				reportSectionMarker(type, index),
				chunkIndex > 0,
			);
			slide.addText(chunk, {
				x: 0.85,
				y: 1.4,
				w: 11.7,
				h: 5.55,
				fontFace: "Microsoft YaHei",
				fontSize: 15,
				color: "213342",
				breakLine: false,
				fit: "shrink",
				valign: "top",
				margin: 0.08,
			});
		}
		if (!imageLoader) continue;
		for (const image of images) {
			const bytes = imageLoader(image);
			if (!Buffer.isBuffer(bytes) || bytes.byteLength === 0) {
				throw new Error(`报告图片为空：${image.name || "未命名图片"}`);
			}
			const slide = addTypedPptxHeading(presentation, section.title, reportSectionMarker(type, index), true);
			const imageBox = { x: 1.05, y: 1.32, width: 11.2, height: 4.72 };
			const size = containImage(bytes, imageBox.width, imageBox.height);
			slide.addImage({
				data: imageDataUri(bytes, image.name),
				x: imageBox.x + (imageBox.width - size.width) / 2,
				y: imageBox.y + (imageBox.height - size.height) / 2,
				w: size.width,
				h: size.height,
			});
			slide.addText(image.caption || "", {
				x: 0.9,
				y: 6.18,
				w: 11.55,
				h: 0.55,
				fontFace: "Microsoft YaHei",
				fontSize: 11,
				color: "213342",
				fit: "shrink",
				valign: "top",
				margin: 0.02,
			});
			slide.addText(`原始图片：${imageSourceLabel(image)}`, {
				x: 0.9,
				y: 6.82,
				w: 11.55,
				h: 0.3,
				fontFace: "Microsoft YaHei",
				fontSize: 8,
				color: "6B7E88",
				fit: "shrink",
			});
		}
	}

	const sources = reportSources(report);
	if (sources.length) {
		const sourceText = sources
			.map(
				(source) =>
					`${source.title}\n${source.source.replace(/^[a-f0-9]{32}\.pptx$/i, "原始客诉报告")} · ${source.location}`,
			)
			.join("\n\n");
		for (const [index, chunk] of splitPptxText(sourceText, 70, 18).entries()) {
			const slide = addTypedPptxHeading(presentation, "引用证据", "来源", index > 0);
			slide.addText(chunk, {
				x: 0.85,
				y: 1.4,
				w: 11.7,
				h: 5.55,
				fontFace: "Microsoft YaHei",
				fontSize: 12,
				color: "213342",
				fit: "shrink",
				valign: "top",
				margin: 0.08,
			});
		}
	}

	const result = await presentation.write({ outputType: "nodebuffer" });
	return Buffer.from(result as Uint8Array);
}

async function createLegacyPptxReport(report: CaseReport): Promise<Buffer> {
	const Presentation = PptxGenJS as unknown as { new (): ExportPresentation };
	const presentation = new Presentation();
	presentation.layout = "LAYOUT_WIDE";
	presentation.author = "满坤品质工程";
	presentation.company = "满坤品质工程";
	presentation.subject = "客诉 8D 报告";
	presentation.title = report.title;
	presentation.theme = {
		headFontFace: "Microsoft YaHei",
		bodyFontFace: "Microsoft YaHei",
		lang: "zh-CN",
	};
	const titleSlide = presentation.addSlide();
	titleSlide.background = { color: "F1F4F6" };
	titleSlide.addText(report.title, {
		x: 0.8,
		y: 1.2,
		w: 11.7,
		h: 1.15,
		fontFace: "Microsoft YaHei",
		fontSize: 28,
		bold: true,
		color: "173548",
		breakLine: false,
		fit: "shrink",
	});
	titleSlide.addText(snapshotLine(report) || "案件资料", {
		x: 0.85,
		y: 2.55,
		w: 11.5,
		h: 0.7,
		fontFace: "Microsoft YaHei",
		fontSize: 13,
		color: "5C6F7C",
		fit: "shrink",
	});
	titleSlide.addText(`生成时间：${new Date(report.createdAt).toLocaleString("zh-CN")}`, {
		x: 0.85,
		y: 3.1,
		w: 11,
		h: 0.45,
		fontFace: "Microsoft YaHei",
		fontSize: 10,
		color: "5C6F7C",
	});
	for (const section of report.sections) {
		const slide = presentation.addSlide();
		slide.addText(section.title, {
			x: 0.65,
			y: 0.45,
			w: 12,
			h: 0.55,
			fontFace: "Microsoft YaHei",
			fontSize: 20,
			bold: true,
			color: "173548",
			fit: "shrink",
		});
		slide.addShape(presentation.ShapeType.line, {
			x: 0.65,
			y: 1.15,
			w: 12,
			h: 0,
			line: { color: "207A79", width: 1.5 },
		});
		slide.addText(section.text || "未填写", {
			x: 0.75,
			y: 1.4,
			w: 11.75,
			h: 5.35,
			fontFace: "Microsoft YaHei",
			fontSize: 15,
			color: "213342",
			breakLine: false,
			fit: "shrink",
			valign: "top",
			margin: 0.08,
		});
	}
	const sourcesSlide = presentation.addSlide();
	sourcesSlide.addText("引用证据", {
		x: 0.65,
		y: 0.45,
		w: 12,
		h: 0.55,
		fontFace: "Microsoft YaHei",
		fontSize: 20,
		bold: true,
		color: "173548",
	});
	sourcesSlide.addText(
		report.sources.length
			? report.sources
					.map(
						(source) =>
							`${source.title}\n${source.source.replace(/^[a-f0-9]{32}\.pptx$/i, "原始客诉报告")} · ${source.location}`,
					)
					.join("\n\n")
			: "无已确认引用证据",
		{
			x: 0.75,
			y: 1.35,
			w: 11.75,
			h: 5.4,
			fontFace: "Microsoft YaHei",
			fontSize: 12,
			color: "213342",
			fit: "shrink",
			valign: "top",
		},
	);
	const result = await presentation.write({ outputType: "nodebuffer" });
	return Buffer.from(result as Uint8Array);
}

export async function createPptxReport(report: CaseReport, imageLoader?: ReportImageLoader): Promise<Buffer> {
	const type = reportTypeOf(report);
	return type ? createTypedPptxReport(report, type, imageLoader) : createLegacyPptxReport(report);
}
