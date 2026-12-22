import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AppError } from "../contracts/protocol.ts";

// 图纸只取图中文字，尺寸符号及公差仍需工程师对图核实。
export async function readDrawing(bytes: Buffer): Promise<string> {
	const failure = new AppError("REVIEW_OCR_FAILED", 422, "图纸文字识别失败，请裁剪清晰区域或上传文字版规格");
	if (
		process.platform !== "win32" ||
		!(
			bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ||
			bytes.subarray(0, 3).toString("hex") === "ffd8ff"
		)
	)
		throw failure;
	return new Promise((resolve, reject) => {
		const child = spawn(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-File", fileURLToPath(new URL("./drawing-ocr.ps1", import.meta.url))],
			{ windowsHide: true, timeout: 25000, stdio: ["pipe", "pipe", "ignore"] },
		);
		let output = "";
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk) => {
			output += chunk;
			if (output.length > 100000) child.kill();
		});
		child.on("error", () => reject(failure));
		child.stdin.on("error", () => reject(failure));
		child.on("close", (code) => {
			if (code !== 0 || !output.trim()) return reject(failure);
			resolve(
				output
					.trim()
					.split(/\r?\n/)
					.map((line, index) => `【图纸识别第 ${index + 1} 行】${line}`)
					.join("\n"),
			);
		});
		child.stdin.end(bytes.toString("base64"));
	});
}
