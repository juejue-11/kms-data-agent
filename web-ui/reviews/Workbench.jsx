import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Alert, Button, Checkbox, ConfigProvider, Empty, Form, Input, Modal, Select, Spin, Table, Tag } from "antd";
import { Detail } from "./Detail.jsx";

const steps = [
	["intake", "资料归集"],
	["clauses", "条款识别"],
	["compare", "差异复核"],
	["controls", "工序清单"],
];
const labels = { pending: "待核对", missing: "待补资料", match: "一致", difference: "有差异" };
const stages = { intake: "资料归集", compare: "差异复核", controls: "工序清单草稿" };
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SUPPORTED_EXTENSIONS = ["pdf", "docx", "xlsx", "txt", "md", "csv", "jpg", "jpeg", "png"];

// 新字段由服务端维护，前端只在展示层补空数组，PATCH 时会显式剔除。
function normalizeTask(task) {
	return {
		...task,
		clauses: Array.isArray(task?.clauses) ? task.clauses : [],
		controls: Array.isArray(task?.controls) ? task.controls : [],
		documents: Array.isArray(task?.documents) ? task.documents : [],
		suggestions: Array.isArray(task?.suggestions) ? task.suggestions : [],
	};
}

function patchPayload(task) {
	return {
		id: task.id,
		revision: task.revision,
		title: task.title,
		part: task.part,
		customerRevision: task.customerRevision,
		clauses: task.clauses,
		controls: task.controls,
		updatedAt: task.updatedAt,
	};
}

function fileExtension(name) {
	const lastDot = name.lastIndexOf(".");
	return lastDot >= 0 ? name.slice(lastDot + 1).toLowerCase() : "";
}

function validateFile(file) {
	if (!file) return "请选择文件";
	if (file.size > MAX_FILE_BYTES) return "单个文件不能超过 8 MiB";
	if (!SUPPORTED_EXTENSIONS.includes(fileExtension(file.name))) {
		return "支持 PDF、DOCX、XLSX、TXT、MD、CSV、JPG、JPEG、PNG 文件";
	}
	return "";
}

function readBase64(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(new Error("读取文件失败，请重新选择"));
		reader.onload = () => {
			const result = String(reader.result || "");
			const comma = result.indexOf(",");
			resolve(comma >= 0 ? result.slice(comma + 1) : result);
		};
		reader.readAsDataURL(file);
	});
}

function stage(task) {
	const current = normalizeTask(task);
	if (!current.clauses.length || current.clauses.every((clause) => !clause.customer)) return "intake";
	// 有机器建议时优先打开差异复核，确保样例任务进入智能审查工作区。
	if (current.suggestions.length) return "compare";
	if (current.controls.length && current.clauses.every((clause) => ["match", "difference"].includes(clause.decision)))
		return "controls";
	return "compare";
}

// 列表中的待处理状态只从已保存条款计算，避免用静态指标代替实际审查风险。
function reviewRisk(task) {
	const current = normalizeTask(task);
	const clauses = current.clauses;
	const suggestions = current.suggestions;
	if (!clauses.length) return { label: "待录入", detail: "暂无条款", color: "default" };
	const counts = clauses.reduce(
		(result, clause) => {
			if (clause.decision === "pending") result.pending += 1;
			if (clause.decision === "missing" || !clause.customer) result.missing += 1;
			if (clause.decision === "difference") result.difference += 1;
			return result;
		},
		{ pending: 0, missing: 0, difference: 0 },
	);
	const machineIssues = suggestions.filter((suggestion) => ["difference", "missing"].includes(suggestion.decision)).length;
	const detail = [
		counts.difference ? "有差异 " + counts.difference : "",
		counts.missing ? "待补 " + counts.missing : "",
		counts.pending ? "待核对 " + counts.pending : "",
		machineIssues ? "机器提示 " + machineIssues : "",
	].filter(Boolean);
	return detail.length
		? { label: "需处理", detail: detail.join(" · "), color: counts.difference || machineIssues ? "red" : "gold" }
		: { label: "已核对", detail: clauses.length + " 条款已核对", color: "green" };
}

function loadRoute() {
	const params = new URLSearchParams(location.search);
	return { id: params.get("task"), step: params.get("step") };
}

async function api(path = "", options) {
	const response = await fetch("/api/reviews" + path, options);
	const result = await response.json().catch(() => null);
	if (!response.ok) throw new Error(result?.error?.message || result?.message || "操作未完成，请重试");
	return result;
}

function request(method, value) {
	return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) };
}

function MetadataFields() {
	return (
		<>
			<Form.Item name="title" label="项目" rules={[{ required: true, whitespace: true, message: "请输入项目名称" }]}>
				<Input maxLength={120} />
			</Form.Item>
			<Form.Item name="part" label="料号">
				<Input maxLength={80} />
			</Form.Item>
			<Form.Item name="customerRevision" label="客户版次">
				<Input maxLength={80} />
			</Form.Item>
		</>
	);
}

function DocumentsPanel({ task, onUpload, onRemove, busy }) {
	const [document, setDocument] = useState(null);
const [internal,setInternal]=useState(false);
	const inputRef = useRef(null);
	const documents = Array.isArray(task.documents) ? task.documents : [];
	const hasCustomerClauses = task.clauses.some((clause) => String(clause.customer || "").trim());

	return (
		<>
			<section className="review-sheet review-documents" aria-label="审查资料">
				<div className="review-sheet-toolbar review-documents-toolbar">
					<div>
						<strong>审查资料</strong>
						<span className="review-toolbar-note">{documents.length ? `${documents.length} 份已上传` : "尚未上传资料"}</span>
					</div>
					<div className="review-upload-actions">
						<input
							ref={inputRef}
							className="review-file-input"
							type="file"
							multiple
							accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.jpg,.jpeg,.png"
							onChange={(event) => {
								const files = Array.from(event.target.files || []);
								event.target.value = "";
								void onUpload(files,internal);
							}}
						/>
						<Select aria-label="资料类型" value={internal?"internal":"customer"} options={[{value:"customer",label:"客户规格"},{value:"internal",label:"内部对照"}]} onChange={value=>setInternal(value==="internal")} />
<Button loading={busy} onClick={() => inputRef.current?.click()}>
							上传资料
						</Button>
						<Button type="primary" loading={busy} disabled={!documents.length && !hasCustomerClauses} onClick={task.onAnalyze}>
							开始智能审查
						</Button>
					</div>
				</div>
				{documents.length ? (
					<div className="review-document-list">
						{documents.map((item) => (
							<div className="review-document-row" key={item.id}>
								<div className="review-document-name">
									<button type="button" className="review-text-link" onClick={() => setDocument(item)}>
										{item.name || "未命名资料"}
									</button>
									<span>{item.text ? `${item.internal?"内部对照":"客户规格"} · ${item.text.length.toLocaleString()} 字` : "未提取到原文"}</span>
								</div>
								<Button type="text" danger loading={busy} onClick={() => onRemove(item.id)}>
									移除
								</Button>
							</div>
						))}
					</div>
				) : (
					<div className="review-document-empty">
						<p>上传客户规格、内部标准或检验资料后开始智能审查。</p>
						<span>支持 PDF、DOCX、XLSX、TXT、MD、CSV、JPG、JPEG、PNG，单个文件不超过 8 MB。图纸识别后请核对尺寸。</span>
					</div>
				)}
			</section>
			<Modal open={Boolean(document)} title={document?.name || "提取原文"} footer={null} onCancel={() => setDocument(null)}>
				<pre className="review-document-text">{document?.text || "未提取到原文"}</pre>
			</Modal>
		</>
	);
}

function Intake({ task, onChange, onUpload, onRemove, onAnalyze, busy }) {
	return (
		<div className="review-intake-layout">
			<section className="review-sheet review-intake" aria-label="资料归集">
				<div className="review-section-heading">
					<strong>任务信息</strong>

				</div>
				{[
					["title", "项目", 120],
					["part", "料号", 80],
					["customerRevision", "客户版次", 80],
				].map(([key, label, maxLength]) => (
					<label key={key}>
						{label}
						<Input
							maxLength={maxLength}
							value={task[key] || ""}
							onChange={(event) => onChange({ ...task, [key]: event.target.value })}
						/>
					</label>
				))}
			</section>
			<DocumentsPanel
				task={{ ...task, onAnalyze }}
				onUpload={onUpload}
				onRemove={onRemove}
				busy={busy}
			/>
		</div>
	);
}

function newClauseId() {
	// 局域网 HTTP 页面也可生成条款标识。
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 15) | 64;
	bytes[8] = (bytes[8] & 63) | 128;
	const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// 只在用户选择会话后读取比对结果，引用未核对前统一记为待复核。
function ComparisonImport({ task, onChange }) {
	const [sessions, setSessions] = useState([]);
	const [session, setSession] = useState(null);
	const [items, setItems] = useState([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		if (!visible) return;
		const controller = new AbortController();
		setLoading(true);
		setError("");
		const endpoint = session
			? "/api/sessions/" + encodeURIComponent(session) + "/messages?limit=100"
			: "/api/sessions?limit=100";
		fetch(endpoint, { signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error("读取会话失败，请重新选择");
				const data = await response.json();
				if (controller.signal.aborted) return;
				if (session) setItems((data.messages || []).filter((item) => item.standardComparison?.rows?.length));
				else setSessions(data.sessions || []);
			})
			.catch((error) => {
				if (!controller.signal.aborted) setError(error.message);
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false);
			});
		return () => controller.abort();
	}, [visible, session]);
	function importRows(message) {
		const rows = message.standardComparison.rows.map((row) => {
			const sources = (message.sources || []).filter(
				(source) =>
					row.evidenceIds?.includes(source.evidenceId) &&
					!message.citationValidation?.invalidIds?.includes(source.evidenceId),
			);
			return {
				id: newClauseId(),
				item: row.item,
				customer: row.customer || "",
				reference: row.reference || "",
				source: sources.map((source) => [source.title, source.location].filter(Boolean).join(" · ")).join("；"),
				decision: "pending",
				note: row.difference || "",
			};
		});
		onChange({ ...task, clauses: [...task.clauses, ...rows] });
		setVisible(false);
	}
	return (
		<>
			<Button
				onClick={() => {
					setItems([]);
					setSession(null);
					setVisible(true);
				}}
			>
				从标准比对导入
			</Button>
			<Modal open={visible} title="导入标准比对" footer={null} onCancel={() => setVisible(false)}>
				<Select
					style={{ width: "100%" }}
					showSearch
					optionFilterProp="label"
					placeholder="选择会话"
					value={session || undefined}
					loading={loading}
					notFoundContent="暂无会话"
					onChange={(id) => {
						setItems([]);
						setSession(id);
					}}
					options={sessions.map((item) => ({ value: item.sessionId, label: item.title || "未命名会话" }))}
				/>
				{error && <Alert type="error" title={error} />}
				{session && !loading && !error && !items.length && (
					<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该会话暂无标准比对结果" />
				)}
				{items.map((item, index) => (
					<div className="review-sheet-toolbar" key={item.requestId || index}>
						<span>
							{item.standardComparison.rows[0].item} · {item.standardComparison.rows.length} 项
						</span>
						<Button onClick={() => importRows(item)}>导入</Button>
					</div>
				))}
			</Modal>
		</>
	);
}

function Clauses({ task, onChange }) {
	function update(id, key, value) {
		// 客户要求改动后重新复核，旧结论不能套用到新条款。
		onChange({
			...task,
			clauses: task.clauses.map((clause) =>
				clause.id === id ? { ...clause, [key]: value, ...(key === "customer" ? { decision: "pending" } : {}) } : clause,
			),
		});
	}
	function remove(id) {
		if (task.controls.some((control) => control.clauseId === id) && !window.confirm("删除该条款及关联的工序草稿？"))
			return;
		onChange({
			...task,
			clauses: task.clauses.filter((clause) => clause.id !== id),
			controls: task.controls.filter((control) => control.clauseId !== id),
		});
	}
	return (
		<section className="review-sheet review-clause-list" aria-label="录入条款">
			<div className="review-clause-toolbar">
				<strong>{task.clauses.length ? task.clauses.length + " 条款" : "条款识别"}</strong>
				<div className="review-clause-actions">
					<ComparisonImport task={task} onChange={onChange} />
					<Button
						onClick={() =>
							onChange({
								...task,
								clauses: [
									...task.clauses,
									{ id: newClauseId(), item: "", customer: "", reference: "", source: "", decision: "pending", note: "" },
								],
							})
						}
					>
						添加条款
					</Button>
				</div>
			</div>
			{task.clauses.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无条款" />}
			{task.clauses.map((clause, i) => (
				<div className="review-clause-row" key={clause.id}>
					<label>
						检验项目
						<Input
							aria-label={"检验项目 " + (i + 1)}
							value={clause.item}
							maxLength={120}
							onChange={(event) => update(clause.id, "item", event.target.value)}
						/>
					</label>
					<label>
						客户规格
						<Input.TextArea
							aria-label={"客户规格 " + (i + 1)}
							value={clause.customer}
							maxLength={1000}
							autoSize={{ minRows: 1, maxRows: 4 }}
							onChange={(event) => update(clause.id, "customer", event.target.value)}
						/>
					</label>
					<label>
						条款来源
						<Input
							aria-label={"条款来源 " + (i + 1)}
							value={clause.source}
							maxLength={240}
							onChange={(event) => update(clause.id, "source", event.target.value)}
						/>
					</label>
					<Button type="text" danger onClick={() => remove(clause.id)}>
						删除
					</Button>
				</div>
			))}
		</section>
	);
}

// 保留每条客户要求、复核结论与工序的对应关系，导出始终标记为草稿。
function exportDraft(task) {
	const rows = [
		[
			"项目",
			"料号",
			"客户版次",
			"检验项目",
			"客户规格",
			"条款来源",
			"内部 MI",
			"差异结论",
			"复核备注",
			"工序",
			"检验方法",
			"检验频次",
			"超差处置",
			"过程控制限",
			"AOI 设备阈值",
			"发布状态",
		],
	];
	for (const control of task.controls) {
		const clause = task.clauses.find((row) => row.id === control.clauseId);
		if (!clause) continue;
		rows.push([
			task.title,
			task.part,
			task.customerRevision,
			clause.item,
			clause.customer,
			clause.source,
			clause.reference,
			labels[clause.decision],
			clause.note,
			control.process,
			control.method,
			control.frequency,
			control.disposition,
			control.limit,
			control.aoi,
			"草稿",
		]);
	}
	const cell = (value = "") => {
		const text = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
		return '"' + text.replaceAll('"', '""') + '"';
	};
	const csv = "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
	const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = task.title.replace(/[<>:"/\\|?*]/g, "_") + "-工序检验控制清单-草稿.csv";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function TaskList({ tasks, onOpen, onNew, onUploadNew, busy, onDelete, error }) {
	const [target, setTarget] = useState(null);
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState("");
	const uploadInputRef = useRef(null);
	const matches = tasks.filter(
		(task) =>
			(!filter || stage(task) === filter) &&
			[task.title, task.part].some((field) => String(field || "").toLowerCase().includes(query.trim().toLowerCase())),
	);
	const columns = [
		{
			title: "项目",
			dataIndex: "title",
			render: (value, task) => (
				<div className="review-task-name">
					<button className="review-text-link" onClick={() => onOpen(task, stage(task))}>
						{value}
					</button>
					{task.part && <span>{task.part}</span>}
				</div>
			),
		},
		{
			title: "当前阶段",
			render: (_, task) => (
				<Tag color={stage(task) === "intake" ? "default" : stage(task) === "compare" ? "gold" : "blue"}>
					{stages[stage(task)]}
				</Tag>
			),
		},
		{
			title: "待处理",
			render: (_, task) => {
				const risk = reviewRisk(task);
				return (
					<div className="review-task-risk">
						<Tag color={risk.color}>{risk.label}</Tag>
						<span>{risk.detail}</span>
					</div>
				);
			},
		},
		{
			title: "下一步",
			render: (_, task) => (
				<Button className="review-next-link" type="link" onClick={() => onOpen(task, stage(task))}>
					{{ intake: "录入资料", compare: "核对条款", controls: "查看工序清单" }[stage(task)]}
				</Button>
			),
		},
		{
			title: "操作",
			width: 112,
			render: (_, task) => (
				<Button type="link" danger disabled={busy} onClick={() => setTarget(task)}>
					删除项目
				</Button>
			),
		},
	];
	return (
		<>
			<Modal
				title="删除项目？"
				open={!!target}
				okText="确认删除"
				okButtonProps={{ danger: true }}
				cancelText="取消"
				confirmLoading={busy}
				onCancel={() => !busy && setTarget(null)}
				onOk={async () => {
					await onDelete(target);
					setTarget(null);
				}}
			>
				项目“{target?.title}”{target?.part && `（料号：${target.part}）`}的资料、条款和工序清单将一并删除，无法恢复。
			</Modal>
			{error && !target && <Alert type="error" title={error} />}
			<header className="review-titlebar">
				<h1>评审任务</h1>
				<div className="review-actions">
					<Input
						allowClear
						placeholder="搜索项目或料号"
						aria-label="搜索项目或料号"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
					<input
						ref={uploadInputRef}
						className="review-file-input"
						type="file"
						accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.jpg,.jpeg,.png"
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file) void onUploadNew(file);
						}}
					/>
					<Button type="primary" loading={busy} onClick={() => uploadInputRef.current?.click()}>
						上传资料新建
					</Button>
					<Button loading={busy} onClick={onNew}>
						手动新建
					</Button>
				</div>
			</header>
			<div className="review-canvas">
				<section className="review-sheet review-queue" aria-label="评审任务列表">
					<div className="review-sheet-toolbar">
						<strong>{matches.length} 项任务</strong>
						<Select
							aria-label="筛选任务状态"
							value={filter}
							onChange={setFilter}
							options={[
								{ value: "", label: "全部阶段" },
								...Object.entries(stages).map(([value, label]) => ({ value, label })),
							]}
						/>
					</div>
					<Table
						rowKey="id"
						columns={columns}
						dataSource={matches}
						scroll={{ x: 780 }}
						pagination={matches.length > 12 ? { pageSize: 12 } : false}
						locale={{
							emptyText: (
								<Empty
									image={Empty.PRESENTED_IMAGE_SIMPLE}
									description={tasks.length ? "没有匹配的任务" : "暂无评审任务"}
								/>
							),
						}}
					/>
				</section>
			</div>
		</>
	);
}

function suggestionFor(task, clauseId) {
	return normalizeTask(task).suggestions.find((suggestion) => suggestion.clauseId === clauseId);
}

function reportRisk(clause, suggestion) {
	if (suggestion?.risk) return suggestion.risk;
	if (clause.decision === "difference") return "人工判定为有差异";
	if (clause.decision === "missing") return "人工判定为待补资料";
	return "未记录风险";
}

function escapeHtml(value) {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function printableReport(task) {
	const current = normalizeTask(task);
	const clauseRows = current.clauses
		.map((clause) => {
			const suggestion = suggestionFor(current, clause.id);
			const control = current.controls.find((item) => item.clauseId === clause.id);
			return `
				<tr>
					<td>${escapeHtml(clause.item)}</td>
					<td>${escapeHtml(clause.customer)}</td>
					<td>${escapeHtml([clause.source,clause.reference,suggestion?.evidence].filter(Boolean).join(" / "))}</td>
					<td>${escapeHtml([reportRisk(clause, suggestion),suggestion?.action,clause.note].filter(Boolean).join(" / "))}</td>
					<td>${escapeHtml(control?.process || "未建立")}</td>
					<td>${escapeHtml(suggestion ? labels[suggestion.decision] || "待核对" : "无机器建议")}</td>
					<td>${escapeHtml(labels[clause.decision] || "待核对")}</td>
				</tr>`;
		})
		.join("");
	const documentRows = current.documents
		.map((document) => `<li>${escapeHtml(document.name)}${document.text ? "" : "（未提取到原文）"}</li>`)
		.join("");
	const controlRows = current.controls
		.map(
			(control) => `<tr><td>${escapeHtml(control.process)}</td><td>${escapeHtml(control.method)}</td><td>${escapeHtml(
				control.frequency,
			)}</td><td>${escapeHtml(control.limit)}</td><td>${escapeHtml(control.disposition)}</td></tr>`,
		)
		.join("");
	return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(current.title)} - 规格审查报告</title>
<style>
body{font:14px/1.6 Arial,"Microsoft YaHei",sans-serif;color:#1f2d38;margin:36px;background:#fff}
h1{font-size:24px;margin:0 0 8px} h2{font-size:17px;margin:28px 0 10px;border-bottom:1px solid #ccd6dd;padding-bottom:6px}
p,ul{margin:6px 0} table{width:100%;border-collapse:collapse;table-layout:fixed} th,td{border:1px solid #ccd6dd;padding:7px;vertical-align:top;word-break:break-word;text-align:left} th{background:#f2f5f7;color:#5b6974}
@media print{body{margin:18mm}h2{break-after:avoid}tr{break-inside:avoid}}
</style></head><body>
<h1>${escapeHtml(current.title)} · 规格审查报告</h1>
<p>料号：${escapeHtml(current.part || "未填写")}　客户版次：${escapeHtml(current.customerRevision || "未填写")}</p>
<h2>审查资料</h2><ul>${documentRows || "<li>暂无资料</li>"}</ul>
<h2>条款结论</h2><table><thead><tr><th>条款</th><th>客户要求</th><th>来源</th><th>风险与措施</th><th>工序</th><th>机器结论</th><th>人工结论</th></tr></thead><tbody>${clauseRows || "<tr><td colspan=\"7\">暂无条款</td></tr>"}</tbody></table>
<h2>工序控制草稿</h2><table><thead><tr><th>工序</th><th>检验方法</th><th>频次</th><th>控制限</th><th>超差处置</th></tr></thead><tbody>${controlRows || "<tr><td colspan=\"5\">暂无工序控制草稿</td></tr>"}</tbody></table>
</body></html>`;
}

function openPrintableReport(task) {
	const popup = window.open("", "_blank");
	if (!popup) throw new Error("打印窗口被浏览器拦截，请允许弹窗后重试");
	popup.document.open();
	popup.document.write(printableReport(task));
	popup.document.close();
	popup.focus();
	popup.print();
}

function ReportPreview({ task, open, onClose, onExport }) {
	const [confirmed, setConfirmed] = useState(false);
	const current = normalizeTask(task);

	useEffect(() => {
		if (open) setConfirmed(false);
	}, [open]);

	return (
		<Modal
			open={open}
			title="报告预览"
			width={980}
			onCancel={onClose}
			footer={
				<div className="review-report-footer">
					<Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
						我已核对人工结论、来源和风险
					</Checkbox>
					<Button type="primary" disabled={!confirmed} onClick={onExport}>
						确认并导出可打印报告
					</Button>
				</div>
			}
		>
			<div className="review-report-preview">
				<div className="review-report-heading">
					<div>
						<h2>{current.title}</h2>
						<p>
							{[current.part, current.customerRevision].filter(Boolean).join(" · ") || "未填写料号和客户版次"}
						</p>
					</div>
					<Tag color="gold">待人工确认</Tag>
				</div>
				<section>
					<h3>审查资料</h3>
					<ul className="review-report-sources">
						{current.documents.length ? (
							current.documents.map((document) => <li key={document.id}>{document.name}</li>)
						) : (
							<li>暂无资料</li>
						)}
					</ul>
				</section>
				<section>
					<h3>条款结论</h3>
					<div className="review-report-table-wrap">
						<table className="review-report-table">
							<thead>
								<tr>
									<th>条款</th>
									<th>来源</th>
									<th>风险与措施</th>
									<th>工序</th>
									<th>机器结论</th>
									<th>人工结论</th>
								</tr>
							</thead>
							<tbody>
								{current.clauses.length ? (
									current.clauses.map((clause) => {
										const suggestion = suggestionFor(current, clause.id);
										const control = current.controls.find((item) => item.clauseId === clause.id);
										return (
											<tr key={clause.id}>
												<td>
													<strong>{clause.item || "未命名条款"}</strong>
													<span>{clause.customer || "客户要求待补"}</span>
												</td>
												<td>{[clause.source,clause.reference,suggestion?.evidence].filter(Boolean).join(" / ") || "资料待补"}</td>
												<td>{[reportRisk(clause,suggestion),suggestion?.action,clause.note].filter(Boolean).join(" / ")}</td>
												<td>{control?.process || "未建立"}</td>
												<td>{suggestion ? labels[suggestion.decision] || "待核对" : "无机器建议"}</td>
												<td>{labels[clause.decision] || "待核对"}</td>
											</tr>
										);
									})
								) : (
									<tr>
										<td colSpan={6}>暂无条款</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</section>
				<section>
					<h3>工序控制草稿</h3>
					<div className="review-report-table-wrap">
						<table className="review-report-table">
							<thead>
								<tr>
									<th>工序</th>
									<th>检验方法</th>
									<th>频次</th>
									<th>控制限</th>
									<th>超差处置</th>
								</tr>
							</thead>
							<tbody>
								{current.controls.length ? (
									current.controls.map((control, index) => (
										<tr key={`${control.clauseId}-${index}`}>
											<td>{control.process || "未填写"}</td>
											<td>{control.method || "未填写"}</td>
											<td>{control.frequency || "未填写"}</td>
											<td>{control.limit || "未填写"}</td>
											<td>{control.disposition || "未填写"}</td>
										</tr>
									))
								) : (
									<tr>
										<td colSpan={5}>暂无工序控制草稿</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</section>
			</div>
		</Modal>
	);
}

function Workbench() {
	const [tasks, setTasks] = useState(null);
	const [route, setRoute] = useState(loadRoute);
	const [draft, setDraft] = useState(null);
	const [reportTask, setReportTask] = useState(null);
	const [step, setStep] = useState("intake");
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [creating, setCreating] = useState(false);
	const [form] = Form.useForm();
	const saved = tasks?.find((task) => task.id === draft?.id);
	const dirty = Boolean(draft && saved && draft !== saved);

	function replaceTask(result) {
		const next = normalizeTask(result);
		setTasks((items) => (items || []).map((item) => (item.id === next.id ? next : item)));
		setDraft(next);
		return next;
	}

	async function load() {
		setError("");
		try {
			const result = await api();
			setTasks(Array.isArray(result) ? result.map(normalizeTask) : []);
		} catch (error) {
			setError(error.message);
		}
	}
	useEffect(() => {
		void load();
	}, []);
	useEffect(() => {
		if (!tasks) return;
		const active = tasks.find((task) => task.id === route.id);
		setDraft(active || null);
		setStep(steps.some(([key]) => key === route.step) ? route.step : active ? stage(active) : "intake");
	}, [tasks, route]);
	useEffect(() => {
		function onBack() {
			const next = loadRoute();
			if (next.id !== route.id && dirty && !window.confirm("离开当前任务并放弃尚未保存的改动？")) {
				history.pushState(null, "", taskUrl(route.id, step));
				return;
			}
			if (next.id === route.id) {
				setStep(steps.some(([key]) => key === next.step) ? next.step : "intake");
				return;
			}

			setRoute(next);
			setError("");
			setNotice("");
		}
		function onLeave(event) {
			if (dirty) event.preventDefault();
		}
		window.addEventListener("popstate", onBack);
		window.addEventListener("beforeunload", onLeave);
		return () => {
			window.removeEventListener("popstate", onBack);
			window.removeEventListener("beforeunload", onLeave);
		};
	}, [route, step, dirty]);

	function taskUrl(id, nextStep) {
		return id ? "/reviews?" + new URLSearchParams({ task: id, step: nextStep }) : "/reviews";
	}
	function open(task, nextStep = "intake") {
		if (busy || (dirty && !window.confirm("离开当前任务并放弃尚未保存的改动？"))) return;
		history.pushState(null, "", taskUrl(task?.id, nextStep));
		setRoute({ id: task?.id, step: nextStep });
		setDraft(task || null);
		setStep(nextStep);
		setNotice("");
		setError("");
	}
	function changeStep(next) {
		if (busy || next === step || !draft) return;
		history.pushState(null, "", taskUrl(draft.id, next));
		setStep(next);
		setNotice("");
	}

	function validateDraft(task) {
		const current = normalizeTask(task);
		if (!String(current.title || "").trim()) throw new Error("请在资料归集填写项目名称");
		if (current.clauses.some((clause) => !String(clause.item || "").trim())) {
			throw new Error("请在条款识别补全检验项目");
		}
		if (current.controls.some((control) => !String(control.process || "").trim())) {
			throw new Error("请在工序清单填写工序名称");
		}
	}

	async function persist(task, showNotice = true) {
		validateDraft(task);
		const result = await api("/" + encodeURIComponent(task.id), request("PATCH", patchPayload(task)));
		const next = replaceTask(result);
		setRoute({ id: next.id, step });
		if (showNotice) setNotice("草稿已保存");
		return next;
	}

	async function save() {
		if (busy || !draft || !dirty) return;
		setBusy(true);
		setError("");
		try {
			await persist(draft);
		} catch (error) {
			setError(error.message);
		} finally {
			setBusy(false);
		}
	}

	async function saveBeforeAction() {
		if (!draft) return null;
		return dirty ? persist(draft, false) : draft;
	}

	async function runAction(action, extra = {}) {
		if (busy || !draft) return null;
		setBusy(true);
		setError("");
		try {
			const current = await saveBeforeAction();
			if (!current) throw new Error("当前任务尚未载入");
			const result = await api(
				"/" + encodeURIComponent(current.id) + "/" + action,
				request("POST", { revision: current.revision, ...extra }),
			);
			if (action === "ask") {
				setNotice("已收到 Agent 回答");
				return result;
			}
			const next = replaceTask(result);
			if (action === "analyze") {
				history.pushState(null, "", taskUrl(next.id, "compare"));
				setRoute({ id: next.id, step: "compare" });
				setStep("compare");
			}
			setNotice({ upload: "资料已上传", remove: "资料已移除", analyze: "智能审查已完成" }[action] || "操作已完成");
			return next;
		} catch (error) {
			setError(error.message);
			return null;
		} finally {
			setBusy(false);
		}
	}

	async function uploadDocuments(files,internal) {
		if (busy || !draft || !files.length) return;
		const invalid = files.map(validateFile).find(Boolean);
		if (invalid) {
			setError(invalid);
			return;
		}
		setBusy(true);
		setError("");
		try {
			let current = await saveBeforeAction();
			if (!current) throw new Error("当前任务尚未载入");
			for (const file of files) {
				const base64 = await readBase64(file);
				const result = await api(
					"/" + encodeURIComponent(current.id) + "/upload",
					request("POST", { revision: current.revision, name: file.name, base64, internal }),
				);
				current = replaceTask(result);
			}
			setNotice(`${files.length} 份资料已上传`);
		} catch (error) {
			setError(error.message);
		} finally {
			setBusy(false);
		}
	}

	async function createFromFile(file) {
		const invalid = validateFile(file);
		if (invalid || busy) {
			if (invalid) setError(invalid);
			return;
		}
		setBusy(true);
		setError("");
		let created = null;
		try {
			created = normalizeTask(await api("", request("POST", { title: file.name, part: "", customerRevision: "" })));
			setTasks((items) => [created, ...(items || [])]);
			history.pushState(null, "", taskUrl(created.id, "intake"));
			setRoute({ id: created.id, step: "intake" });
			setDraft(created);
			const base64 = await readBase64(file);
			const uploaded = await api(
				"/" + encodeURIComponent(created.id) + "/upload",
				request("POST", { revision: created.revision, name: file.name, base64 }),
			);
			replaceTask(uploaded);
			setNotice("已创建任务并上传资料");
		} catch (error) {
			setError(created ? `任务已创建，资料上传失败：${error.message}` : error.message);
		} finally {
			setBusy(false);
		}
	}

	async function askAgent(question) {
		if (!String(question || "").trim()) return null;
		return runAction("ask", { question: question.trim() });
	}

	async function removeDocument(documentId) {
		if (!draft) return null;
		if (!window.confirm("移除资料后，已提取到草稿的条款会保留。是否继续？")) return null;
		return runAction("remove", { documentId });
	}

	async function openReport() {
		if (busy || !draft) return;
		setBusy(true);
		setError("");
		try {
			const current = await saveBeforeAction();
			setReportTask(current);
		} catch (error) {
			setError(error.message);
		} finally {
			setBusy(false);
		}
	}

	function exportReport() {
		try {
			openPrintableReport(reportTask);
			setReportTask(null);
			setNotice("可打印报告已生成");
		} catch (error) {
			setError(error.message);
		}
	}

	async function create(values) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const result = normalizeTask(await api("", request("POST", values)));
			setTasks((items) => [result, ...items]);
			history.pushState(null, "", taskUrl(result.id, "intake"));
			setRoute({ id: result.id, step: "intake" });
			setDraft(result);
			setCreating(false);
		} catch (error) {
			setError(error.message);
		} finally {
			setBusy(false);
		}
	}
	async function deleteTask(task) {
		setBusy(true);
		setError("");
		try {
			// 服务器确认删除后再更新列表，保留当前搜索和阶段筛选。
			await api(`/${task.id}`, request("DELETE", { revision: task.revision }));
			setTasks((items) => items.filter((item) => item.id !== task.id));
		} catch (error) {
			setError(`删除失败：${error.message}`);
		} finally {
			setBusy(false);
		}
	}
	function change(task) {
		if (!busy) {
			setDraft(normalizeTask(task));
			setNotice("");
		}
	}

	if (!tasks)
		return (
			<div className="review-load">
				{error ? (
					<Alert type="error" title={error} action={<Button onClick={load}>重试</Button>} />
				) : (
					<Spin aria-label="正在载入" />
				)}
			</div>
		);
	return (
		<>
			{draft ? (
				<>
					<header className="review-titlebar">
						<div className="review-title">
							<Button type="link" onClick={() => open(null)}>
								评审任务
							</Button>
							<span aria-hidden="true">/</span>
							<h1>
								{
									{ intake: "资料归集", clauses: "条款识别", compare: "标准差异复核", controls: "工序检验控制清单" }[
										step
									]
								}
							</h1>
							{step !== "intake" && (
								<span className="review-context">
									{[draft.title, draft.part, draft.customerRevision].filter(Boolean).join(" · ")}
								</span>
							)}
							{step === "controls" && <Tag color="gold">草稿</Tag>}
						</div>
						<div className="review-actions">
							<span role="status">{notice}</span>
							<Button type="primary" loading={busy} disabled={!dirty} onClick={save}>
								保存草稿
							</Button>
							{step!=="intake" && <Button type="primary" loading={busy} onClick={()=>runAction("analyze")}>{draft.suggestions.length?"重新审查":"开始智能审查"}</Button>}
<Button loading={busy} disabled={!draft.clauses.length} onClick={openReport}>
								预览报告
							</Button>
							{step === "controls" && (
								<Button
									disabled={!draft.controls.length || draft.controls.some((control) => !String(control.process || "").trim())}
									onClick={() => exportDraft(draft)}
								>
									导出草稿
								</Button>
							)}
						</div>
					</header>
					<div className="review-subbar">
						<nav aria-label="评审步骤">
							{steps.map(([key, label]) => (
								<button
									type="button"
									key={key}
									onClick={() => changeStep(key)}
									aria-current={step === key ? "step" : undefined}
								>
									{label}
								</button>
							))}
						</nav>
					</div>
					<div className="review-canvas">
						{error && <Alert type="error" showIcon title={error} />}
						{step === "intake" ? (
							<Intake
								task={draft}
								onChange={change}
								onUpload={uploadDocuments}
								onRemove={removeDocument}
								onAnalyze={() => runAction("analyze")}
								busy={busy}
							/>
						) : step === "clauses" ? (
							<Clauses task={draft} onChange={change} />
						) : draft.clauses.length ? (
							<Detail task={draft} step={step} onChange={change} onAsk={askAgent} busy={busy} />
						) : (
							<section className="review-sheet review-load">
								<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无客户条款">
									<Button onClick={() => changeStep("clauses")}>录入条款</Button>
								</Empty>
							</section>
						)}
					</div>
				</>
			) : (
				<>
					{route.id && <Alert type="warning" title="找不到该评审任务" closable />}
					<TaskList
						tasks={tasks}
						onOpen={open}
						onUploadNew={createFromFile}
						onDelete={deleteTask}
						error={!creating && error}
						busy={busy}
						onNew={() => {
							form.resetFields();
							setError("");
							setCreating(true);
						}}
					/>
				</>
			)}
			<Modal
				title="新建评审"
				open={creating}
				onCancel={() => !busy && setCreating(false)}
				onOk={form.submit}
				okText="创建"
				cancelText="取消"
				confirmLoading={busy}
			>
				{error && !draft && <Alert type="error" title={error} />}
				<Form form={form} layout="vertical" onFinish={create}>
					<MetadataFields />
				</Form>
			</Modal>
			<ReportPreview
				task={reportTask}
				open={Boolean(reportTask)}
				onClose={() => setReportTask(null)}
				onExport={exportReport}
			/>
		</>
	);
}

createRoot(document.getElementById("review-app")).render(
	<ConfigProvider
		theme={{
			token: { colorPrimary: "#6750cc", borderRadius: 8, fontFamily: '"PingFang SC", "Microsoft YaHei", sans-serif' },
		}}
	>
		<Workbench />
	</ConfigProvider>,
);
