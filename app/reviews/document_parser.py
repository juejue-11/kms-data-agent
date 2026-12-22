#!/usr/bin/env python3
"""离线解析 DOCX、XLSX 和 PDF；只从 stdin 读取附件，不访问网络或文件路径。"""

from __future__ import annotations

import io
import json
import sys
import zipfile
from datetime import date, datetime
from typing import Any, Iterable

MAX_INPUT_BYTES = 16 * 1024 * 1024
MAX_OUTPUT_CHARS = 1_000_000
MAX_ZIP_MEMBERS = 2_000
MAX_ZIP_ENTRY_BYTES = 16 * 1024 * 1024
MAX_ZIP_TOTAL_BYTES = 64 * 1024 * 1024
MAX_SHEETS = 100
MAX_ROWS_PER_SHEET = 20_000
MAX_COLUMNS_PER_SHEET = 300
MAX_CELLS = 200_000
MAX_PAGES = 200


class ParseFailure(Exception):
    """把可预期的失败转换成稳定的业务错误码。"""

    def __init__(self, code: str, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def output_failure(error: ParseFailure) -> None:
    print(
        json.dumps(
            {"ok": False, "code": error.code, "status": error.status, "message": error.message},
            ensure_ascii=True,
        )
    )


def output_success(lines: Iterable[str], warnings: list[str] | None = None) -> None:
    text = "\n".join(line for line in lines if line.strip()).strip()
    if not text:
        raise ParseFailure("REVIEW_DOCUMENT_EMPTY", "文档中没有可提取的文字")
    if len(text) > MAX_OUTPUT_CHARS:
        raise ParseFailure("REVIEW_DOCUMENT_OUTPUT_TOO_LARGE", "文档解析结果超过 100 万字限制", 413)
    payload: dict[str, Any] = {"ok": True, "text": text}
    if warnings:
        payload["warnings"] = warnings
    print(json.dumps(payload, ensure_ascii=True))


def display_name(value: str) -> str:
    # 只在结果中显示文件名，不把调用方可能传入的本地路径暴露给业务层。
    name = value.replace("\\", "/").rsplit("/", 1)[-1].strip()
    return name or "未命名文档"


def clean(value: Any, limit: int = 8_000) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        text = value.isoformat(sep=" ") if isinstance(value, datetime) else value.isoformat()
    else:
        text = str(value)
    return " ".join(text.replace("\r", " ").replace("\n", " ").split())[:limit]


def check_zip_limits(data: bytes) -> zipfile.ZipFile:
    if not data.startswith(b"PK"):
        raise ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "Office 文件不是有效的 ZIP 文档")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        infos = archive.infolist()
    except (OSError, zipfile.BadZipFile) as error:
        raise ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "Office 文件无法读取，请检查文件是否损坏") from error
    if len(infos) > MAX_ZIP_MEMBERS:
        archive.close()
        raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "Office 文件包含过多内部条目", 413)
    total = 0
    for info in infos:
        if info.file_size < 0 or info.file_size > MAX_ZIP_ENTRY_BYTES:
            archive.close()
            raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "Office 文件内部条目超过大小限制", 413)
        total += info.file_size
        if total > MAX_ZIP_TOTAL_BYTES:
            archive.close()
            raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "Office 文件解压后超过资源限制", 413)
    return archive


def parse_docx(data: bytes, name: str) -> None:
    archive = check_zip_limits(data)
    try:
        try:
            from docx import Document
            from docx.document import Document as DocumentClass
            from docx.oxml.table import CT_Tbl
            from docx.oxml.text.paragraph import CT_P
            from docx.table import Table, _Cell
            from docx.text.paragraph import Paragraph
        except ImportError as error:
            raise ParseFailure("REVIEW_DOCUMENT_PARSER_UNAVAILABLE", "当前环境缺少 DOCX 解析依赖", 503) from error

        try:
            document = Document(io.BytesIO(data))
        except Exception as error:
            raise ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "DOCX 文件无法读取，请检查文件是否损坏") from error

        def blocks(parent: Any) -> Iterable[Any]:
            if isinstance(parent, DocumentClass):
                container = parent.element.body
            elif isinstance(parent, _Cell):
                container = parent._tc
            else:
                raise TypeError("unsupported DOCX parent")
            for child in container.iterchildren():
                if isinstance(child, CT_P):
                    yield Paragraph(child, parent)
                elif isinstance(child, CT_Tbl):
                    yield Table(child, parent)

        lines: list[str] = [f"【文件：{name}】"]
        paragraph_number = 0
        table_number = 0
        for block in blocks(document):
            if isinstance(block, Paragraph):
                paragraph_number += 1
                value = clean(block.text)
                if value:
                    lines.append(f"【段落 {paragraph_number}】{value}")
            elif isinstance(block, Table):
                table_number += 1
                for row_number, row in enumerate(block.rows, 1):
                    values = [clean(cell.text) for cell in row.cells]
                    while values and not values[-1]:
                        values.pop()
                    if any(values):
                        lines.append(f"【表：表 {table_number}，第 {row_number} 行】{' | '.join(values)}")

        media = [info for info in archive.infolist() if info.filename.startswith("word/media/")]
        if not any(line.strip() and not line.startswith("【文件：") for line in lines):
            if media:
                raise ParseFailure("REVIEW_DOCUMENT_OCR_UNAVAILABLE", "DOCX 仅包含图片，请将图片另存为 PNG 或 JPG 后上传")
            raise ParseFailure("REVIEW_DOCUMENT_EMPTY", "DOCX 中没有可提取的文字")
        output_success(lines)
    finally:
        archive.close()


def parse_xlsx(data: bytes, name: str) -> None:
    archive = check_zip_limits(data)
    archive.close()
    try:
        from openpyxl import load_workbook
    except ImportError as error:
        raise ParseFailure("REVIEW_DOCUMENT_PARSER_UNAVAILABLE", "当前环境缺少 XLSX 解析依赖", 503) from error

    try:
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as error:
        raise ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "XLSX 文件无法读取，请检查文件是否损坏或受密码保护") from error

    try:
        if len(workbook.worksheets) > MAX_SHEETS:
            raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "XLSX 工作表数量超过限制", 413)
        lines: list[str] = [f"【文件：{name}】"]
        cell_count = 0
        for sheet in workbook.worksheets:
            # 有些导出的工作簿省略 dimension，不能把 None 当作异常文件。
            if (sheet.max_row or 0) > MAX_ROWS_PER_SHEET or (sheet.max_column or 0) > MAX_COLUMNS_PER_SHEET:
                raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", f"工作表“{sheet.title}”超过行列资源限制", 413)
            for row_number, row in enumerate(sheet.iter_rows(values_only=True), 1):
                if row_number > MAX_ROWS_PER_SHEET or len(row) > MAX_COLUMNS_PER_SHEET:
                    raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", f"工作表“{sheet.title}”超过行列资源限制", 413)
                values = [clean(value) for value in row]
                while values and not values[-1]:
                    values.pop()
                if not any(values):
                    continue
                cell_count += len(values)
                if cell_count > MAX_CELLS:
                    raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "XLSX 非空单元格数量超过限制", 413)
                lines.append(f"【表：{clean(sheet.title, 200)}，第 {row_number} 行】{' | '.join(values)}")
        if len(lines) == 1:
            raise ParseFailure("REVIEW_DOCUMENT_EMPTY", "XLSX 中没有可提取的文字")
        output_success(lines)
    finally:
        workbook.close()


def page_lines(page_number: int, text: str) -> list[str]:
    values = [clean(line) for line in text.splitlines() if clean(line)]
    return [f"【第 {page_number} 页】", *values] if values else []


def parse_pdf(data: bytes, name: str) -> None:
    del name  # PDF 的页码已经是比文件名更精确的出处。
    try:
        import fitz
    except ImportError:
        fitz = None

    if fitz is not None:
        try:
            document = fitz.open(stream=data, filetype="pdf")
        except Exception as error:
            raise ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "PDF 文件无法读取，请检查文件是否损坏或受密码保护") from error
        try:
            if document.page_count > MAX_PAGES:
                raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "PDF 页数超过 200 页限制", 413)
            lines: list[str] = []
            image_pages: list[int] = []
            for page_number, page in enumerate(document, 1):
                text = page.get_text("text") or ""
                lines.extend(page_lines(page_number, text))
                if not text.strip() and page.get_images(full=True):
                    image_pages.append(page_number)
            if image_pages:
                if lines:
                    warnings = [f"【第 {page} 页】扫描图像未识别：请将图片另存为 PNG 或 JPG 后上传" for page in image_pages]
                    output_success(lines, warnings)
                    return
                raise ParseFailure("REVIEW_DOCUMENT_OCR_UNAVAILABLE", "PDF 仅包含扫描图片，请将图片另存为 PNG 或 JPG 后上传")
            if lines:
                output_success(lines)
                return
            raise ParseFailure("REVIEW_DOCUMENT_EMPTY", "PDF 中没有可提取的文字")
        finally:
            document.close()

    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        if len(reader.pages) > MAX_PAGES:
            raise ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "PDF 页数超过 200 页限制", 413)
        lines: list[str] = []
        for page_number, page in enumerate(reader.pages, 1):
            lines.extend(page_lines(page_number, page.extract_text() or ""))
        if lines:
            output_success(lines)
            return
    except ParseFailure:
        raise
    except Exception as error:
        raise ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "PDF 文件无法读取，请检查文件是否损坏或受密码保护") from error
    raise ParseFailure("REVIEW_DOCUMENT_EMPTY", "PDF 中没有可提取的文字")


def parse_image(data: bytes) -> None:
    del data
    # 图片 OCR 由独立模块负责，这里明确返回边界错误，不伪造识别结果。
    raise ParseFailure("REVIEW_DOCUMENT_OCR_UNAVAILABLE", "图片和扫描图纸由独立 OCR 模块处理")


def parse(format_name: str, name: str, data: bytes) -> None:
    if format_name == "docx":
        parse_docx(data, name)
    elif format_name == "xlsx":
        parse_xlsx(data, name)
    elif format_name == "pdf":
        parse_pdf(data, name)
    elif format_name == "image":
        parse_image(data)
    else:
        raise ParseFailure("REVIEW_DOCUMENT_UNSUPPORTED", "当前 Python 解析器不支持该格式", 415)


def main() -> None:
    if len(sys.argv) < 3:
        output_failure(ParseFailure("INVALID_INPUT", "解析参数不完整", 400))
        return
    data = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
    if len(data) > MAX_INPUT_BYTES:
        output_failure(ParseFailure("REVIEW_DOCUMENT_TOO_LARGE", "文档超过 16 MB 大小限制", 413))
        return
    try:
        parse(sys.argv[1], display_name(sys.argv[2]), data)
    except ParseFailure as error:
        output_failure(error)
    except Exception as error:
        # 不把 Python 堆栈或本地路径返回给业务层，只保留可执行的失败提示。
        del error
        output_failure(ParseFailure("REVIEW_DOCUMENT_PARSE_FAILED", "文档解析失败，请检查文件格式和完整性"))


if __name__ == "__main__":
    main()
