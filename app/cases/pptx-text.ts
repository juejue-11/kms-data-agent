import { unzipSync } from "fflate";

// PPTX 是 ZIP 包，只读取幻灯片 XML 中的文本节点，避免引入完整的 Office 解析依赖。
const MAX_SLIDES = 120;
const MAX_SLIDE_BYTES = 512 * 1024;
const SLIDE_PATH = /^ppt\/slides\/slide(\d+)\.xml$/;

export interface PptxSlideText {
	page: number;
	text: string;
}

/** 解压 PPTX 并返回按页号排序的真实文本；非 ZIP 或无文本时返回空数组。 */
export function extractPptxSlides(bytes: Buffer): PptxSlideText[] {
	if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return [];
	let archive: Record<string, Uint8Array>;
	try {
		archive = unzipSync(bytes, {
			filter: (file) => {
				const match = SLIDE_PATH.exec(file.name);
				return Boolean(match && Number(match[1]) <= MAX_SLIDES && file.originalSize <= MAX_SLIDE_BYTES);
			},
		});
	} catch {
		return [];
	}
	const slides: PptxSlideText[] = [];
	for (const [path, data] of Object.entries(archive)) {
		const page = Number(SLIDE_PATH.exec(path)?.[1] ?? 0);
		if (!page) continue;
		const xml = new TextDecoder().decode(data);
		const parts: string[] = [];
		for (const match of xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)) {
			const value = decodeXmlEntities(match[1] ?? "").trim();
			if (value) parts.push(value);
		}
		if (parts.length) slides.push({ page, text: parts.join(" ") });
	}
	return slides.sort((left, right) => left.page - right.page);
}

// 幻灯片文本使用 XML 实体转义，先还原数字实体，再还原命名实体。
function decodeXmlEntities(value: string): string {
	return value
		.replace(/&#x([0-9a-f]+);/gi, (_match: string, hex: string) => safeCodePoint(Number.parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_match: string, decimal: string) => safeCodePoint(Number(decimal)))
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&amp;", "&");
}

function safeCodePoint(code: number): string {
	return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}
