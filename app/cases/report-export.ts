import { readFileSync } from "node:fs";
import type { Browser } from "playwright";
import { chromium } from "playwright";
import PptxGenJS from "pptxgenjs";
import { reportPaper } from "../../web-ui/cases/js/panels.js";
import { AppError } from "../contracts/protocol.ts";
import type { CaseReport, ComplaintCase } from "./types.ts";

interface ExportSlide {
	background: { color: string };
	addText(text: string, options: Record<string, unknown>): void;
	addShape(shape: string, options: Record<string, unknown>): void;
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
	return [snapshot.customer, snapshot.part, snapshot.customerPart, snapshot.batch]
		.filter((value): value is string => typeof value === "string" && Boolean(value))
		.join("  |  ");
}

// PDF 使用页面现有报告模板和样式，避免预览与下载各自维护一份结构。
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

export async function createPdfReport(
	report: CaseReport,
	record: ComplaintCase,
	options: { hideInternal?: boolean } = {},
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

export async function createPptxReport(report: CaseReport): Promise<Buffer> {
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
			? report.sources.map((source) => `${source.title}\n${source.source} · ${source.location}`).join("\n\n")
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
