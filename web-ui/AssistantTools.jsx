import React from "react";
import { createRoot } from "react-dom/client";
import { BarChartOutlined, CheckOutlined, FileSearchOutlined, PaperClipOutlined } from "@ant-design/icons";
import { Button, ConfigProvider, Popover, Tooltip } from "antd";

const labels = {
	total: "总 token",
	input: "输入 token",
	output: "输出 token",
	cacheRead: "缓存读取",
	cacheWrite: "缓存写入",
	cacheRate: "缓存命中率",
	cost: "估算费用",
	elapsed: "耗时",
	model: "模型",
};
function Usage({ fields, usage }) {
	if (usage === "idle") return "发送问题后可查看本轮用量。";
	return (
		<div className="round-metrics">
			<dl>
				{Object.entries(labels).map(([key, label]) => (
					<div key={key}>
						<dt>{label}</dt>
						<dd>{fields[key]}</dd>
					</div>
				))}
			</dl>
			按模型单价估算，1 美元按 7.2 元折算。
		</div>
	);
}
// 输入区只保留直接操作，回答完成后再提供用量明细。
function AssistantTools({ locked, compare, onCompare, onAttach, usage, fields }) {
	return (
		<div className="assistant-actions">
			<Tooltip title="最多 3 个文件，合计 8 MB · TXT、MD、CSV、TSV、DOCX、XLSX、文字版 PDF">
				<Button type="text" disabled={locked} onClick={onAttach} icon={<PaperClipOutlined />}>
					添加附件
				</Button>
			</Tooltip>
			<Tooltip title="逐项比对客户要求和参考标准，列出差异和缺失项">
				<Button
					color={compare ? "primary" : "default"}
					variant={compare ? "filled" : "text"}
					aria-pressed={compare}
					disabled={locked}
					onClick={onCompare}
					icon={compare ? <CheckOutlined /> : <FileSearchOutlined />}
				>
					标准比对
				</Button>
			</Tooltip>
			{usage === "complete" && (
				<Popover trigger="click" placement="top" title="上轮用量" content={<Usage fields={fields} usage={usage} />}>
					<Button type="text" aria-label="上轮用量" icon={<BarChartOutlined />}>
						<span className="round-label">上轮用量</span>
					</Button>
				</Popover>
			)}
		</div>
	);
}
export function mountAssistantTools(actions) {
	const root = createRoot(document.getElementById("assistant-tools"));
	return (props) =>
		root.render(
			<ConfigProvider
				theme={{
					token: { colorPrimary: "#6750cc", colorText: "#57516b", fontSize: 13, borderRadius: 7 },
					components: { Button: { paddingInline: 9, autoInsertSpace: false } },
				}}
			>
				<AssistantTools key={props.session} {...actions} {...props} />
			</ConfigProvider>,
		);
}
