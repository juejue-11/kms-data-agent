import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { AppError } from "../../app/contracts/protocol.ts";
import { extractReviewDocument } from "../../app/reviews/documents.ts";

function zipFixture(entries: Record<string, string>): Buffer {
	return Buffer.from(
		zipSync(Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, strToU8(value)]))),
	);
}

function minimalDocx(): Buffer {
	return zipFixture({
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
		"_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
		"word/document.xml": `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>客户要求A</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>项目</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>结果</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>孔径</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>合格</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:sectPr/>
  </w:body>
</w:document>`,
	});
}

function minimalXlsx(): Buffer {
	return zipFixture({
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
		"_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="检验表" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
		"xl/styles.xml": `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="0"/>
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  <dxfs count="0"/><tableStyles count="0"/>
</styleSheet>`,
		"xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>批次</t></is></c><c r="B1" t="inlineStr"><is><t>结果</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>B-1</t></is></c><c r="B2" t="inlineStr"><is><t>合格</t></is></c></row>
  </sheetData>
</worksheet>`,
	});
}

function minimalPdf(text: string): Buffer {
	const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
	const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
		`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let pdf = "%PDF-1.4\n";
	const offsets = [0];
	for (const [index, object] of objects.entries()) {
		offsets.push(Buffer.byteLength(pdf, "latin1"));
		pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
	}
	const xrefOffset = Buffer.byteLength(pdf, "latin1");
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return Buffer.from(pdf, "latin1");
}

test("文本和 Markdown 按行保留文件出处", async () => {
	const result = await extractReviewDocument("规格.md", Buffer.from("# 标题\n客户要求A\n", "utf8"));

	assert.match(result, /【文件：规格\.md】/);
	assert.match(result, /【第 1 行】# 标题/);
	assert.match(result, /【第 2 行】客户要求A/);
});

test("CSV 保留表名和物理行号", async () => {
	const result = await extractReviewDocument("检验记录.csv", Buffer.from("项目,结果\n孔径,合格\n", "utf8"));

	assert.match(result, /【表：检验记录\.csv】/);
	assert.match(result, /【表：检验记录\.csv，第 1 行】项目 \| 结果/);
	assert.match(result, /【表：检验记录\.csv，第 2 行】孔径 \| 合格/);
});

test("DOCX 提取段落和表格，并标注结构出处", async () => {
	const result = await extractReviewDocument("客户规格.docx", minimalDocx());

	assert.match(result, /【段落 1】客户要求A/);
	assert.match(result, /【表：表 1，第 1 行】项目 \| 结果/);
	assert.match(result, /【表：表 1，第 2 行】孔径 \| 合格/);
});

test("XLSX 提取工作表和行号", async () => {
	const result = await extractReviewDocument("检验数据.xlsx", minimalXlsx());

	assert.match(result, /【表：检验表，第 1 行】批次 \| 结果/);
	assert.match(result, /【表：检验表，第 2 行】B-1 \| 合格/);
});

test("文本 PDF 标注真实页码", async () => {
	const result = await extractReviewDocument("客户报告.pdf", minimalPdf("Acceptance requirement"));

	assert.match(result, /【第 1 页】/);
	assert.match(result, /Acceptance requirement/);
});

test("不支持的格式、超限文件和扫描图纸返回明确 AppError", async () => {
	await assert.rejects(
		extractReviewDocument("说明.exe", Buffer.from("not supported", "utf8")),
		(error: unknown) => error instanceof AppError && error.code === "REVIEW_DOCUMENT_UNSUPPORTED",
	);
	await assert.rejects(
		extractReviewDocument("超大.txt", Buffer.alloc(16 * 1024 * 1024 + 1)),
		(error: unknown) => error instanceof AppError && error.code === "REVIEW_DOCUMENT_TOO_LARGE",
	);
	await assert.rejects(
		extractReviewDocument(
			"扫描图纸.png",
			Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
				"base64",
			),
		),
		(error: unknown) => error instanceof AppError && error.code === "REVIEW_DOCUMENT_OCR_UNAVAILABLE",
	);
});
