import { unzipSync } from "fflate";

const MAX_XML_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MEDIA_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g)$/i;

function slideRelationshipPath(page: number): string {
	if (!Number.isInteger(page) || page < 1 || page > 1000) throw new Error("PPT 页面号无效");
	return `ppt/slides/_rels/slide${page}.xml.rels`;
}

function extractEntry(bytes: Buffer, path: string, maxBytes: number): Uint8Array | undefined {
	try {
		const archive = unzipSync(bytes, {
			filter: (file) => file.name === path && file.originalSize <= maxBytes,
		});
		return archive[path];
	} catch {
		return undefined;
	}
}

function mediaPaths(bytes: Buffer, page: number): string[] {
	if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return [];
	const relationships = extractEntry(bytes, slideRelationshipPath(page), MAX_XML_BYTES);
	if (!relationships) return [];
	const xml = new TextDecoder().decode(relationships);
	const found = new Set<string>();
	for (const match of xml.matchAll(/<Relationship\b[^>]*\bType="[^"]*\/image"[^>]*\bTarget="\.\.\/media\/([^"]+)"/g)) {
		const name = match[1];
		if (name && MEDIA_NAME.test(name)) found.add(`ppt/media/${name}`);
	}
	return [...found];
}

// 只解压原 PPTX 指定页面所引用的图片，原件仍由案件附件接口管理。
export function listPptxPageMedia(bytes: Buffer, page: number): string[] {
	return mediaPaths(bytes, page).map((path) => path.slice("ppt/media/".length));
}

export function readPptxPageMedia(
	bytes: Buffer,
	page: number,
	name: string,
): { bytes: Uint8Array; type: string } | null {
	if (!MEDIA_NAME.test(name)) return null;
	const path = `ppt/media/${name}`;
	if (!mediaPaths(bytes, page).includes(path)) return null;
	const media = extractEntry(bytes, path, MAX_IMAGE_BYTES);
	if (!media) return null;
	const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
	return { bytes: media, type: extension === "png" ? "image/png" : "image/jpeg" };
}
