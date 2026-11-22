import { existsSync } from "node:fs";
import PDFDocument from "pdfkit";
import PptxGenJS from "pptxgenjs";
import { AppError } from "../contracts/protocol.ts";
import type { CaseReport } from "./types.ts";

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

function chineseFontPath(): string {
	const candidates = [
		process.env.PCB_REPORT_FONT,
		"C:/Windows/Fonts/simhei.ttf",
		"/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf",
		"/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
	].filter((path): path is string => Boolean(path));
	const path = candidates.find((candidate) => existsSync(candidate) && !candidate.endsWith(".ttc"));
	if (!path) throw new AppError("REPORT_FONT_UNAVAILABLE", 503, "未找到可用于中文 PDF 的字体");
	return path;
}

function snapshotLine(report: CaseReport): string {
	const snapshot = report.caseSnapshot || {};
	return [snapshot.customer, snapshot.part, snapshot.customerPart, snapshot.batch]
		.filter((value): value is string => typeof value === "string" && Boolean(value))
		.join("  |  ");
}

export function createPdfReport(report: CaseReport): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		try {
			const document = new PDFDocument({ size: "A4", margin: 52, bufferPages: true });
			document.font(chineseFontPath());
			const chunks: Buffer[] = [];
			document.on("data", (chunk: Buffer) => chunks.push(chunk));
			document.on("end", () => resolve(Buffer.concat(chunks)));
			document.on("error", reject);
			document.fontSize(20).fillColor("#173548").text(report.title, { width: 490 });
			document
				.moveDown(0.5)
				.fontSize(9)
				.fillColor("#5c6f7c")
				.text(snapshotLine(report) || "案件资料");
			document
				.moveDown(0.35)
				.fontSize(9)
				.text(`生成时间：${new Date(report.createdAt).toLocaleString("zh-CN")}`);
			for (const section of report.sections) {
				document.moveDown(1).fontSize(13).fillColor("#207a79").text(section.title);
				document
					.moveDown(0.25)
					.fontSize(10)
					.fillColor("#213342")
					.text(section.text || "未填写", {
						width: 490,
						lineGap: 4,
					});
			}
			document.moveDown(1).fontSize(13).fillColor("#207a79").text("引用证据");
			if (report.sources.length) {
				for (const source of report.sources) {
					document
						.moveDown(0.3)
						.fontSize(9)
						.fillColor("#213342")
						.text(`${source.title}  ${source.source}  ${source.location}`);
				}
			} else {
				document.moveDown(0.3).fontSize(9).fillColor("#5c6f7c").text("无已确认引用证据");
			}
			document.end();
		} catch (error) {
			reject(error);
		}
	});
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
