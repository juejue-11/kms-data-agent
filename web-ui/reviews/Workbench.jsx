import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Alert, Button, ConfigProvider, Empty, Form, Input, Modal, Select, Spin, Table, Tag } from "antd";
import { Detail } from "./Detail.jsx";

const steps = [
	["intake", "资料归集"],
	["clauses", "条款识别"],
	["compare", "差异复核"],
	["controls", "工序清单"],
];
const labels = { pending: "待核对", missing: "待补资料", match: "一致", difference: "有差异" };
const stages = { intake: "资料归集", compare: "差异复核", controls: "工序清单草稿" };

function stage(task) {
	if (!task.clauses.length || task.clauses.every((clause) => !clause.customer)) return "intake";
	if (task.controls.length && task.clauses.every((clause) => ["match", "difference"].includes(clause.decision)))
		return "controls";
	return "compare";
}

// 列表中的待处理状态只从已保存条款计算，避免用静态指标代替实际审查风险。
function reviewRisk(task) {
	const clauses = Array.isArray(task.clauses) ? task.clauses : [];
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
	const detail = [
		counts.difference ? "有差异 " + counts.difference : "",
		counts.missing ? "待补 " + counts.missing : "",
		counts.pending ? "待核对 " + counts.pending : "",
	].filter(Boolean);
	return detail.length
		? { label: "需处理", detail: detail.join(" · "), color: counts.difference ? "red" : "gold" }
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

function Intake({ task, onChange }) {
	return (
		<section className="review-sheet review-intake" aria-label="资料归集">
			{[
				["title", "项目", 120],
				["part", "料号", 80],
				["customerRevision", "客户版次", 80],
			].map(([key, label, maxLength]) => (
				<label key={key}>
					{label}
					<Input
						maxLength={maxLength}
						value={task[key]}
						onChange={(event) => onChange({ ...task, [key]: event.target.value })}
					/>
				</label>
			))}
		</section>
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

function TaskList({ tasks, onOpen, onNew }) {
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState("");
	const matches = tasks.filter(
		(task) =>
			(!filter || stage(task) === filter) &&
			[task.title, task.part].some((field) => field.toLowerCase().includes(query.trim().toLowerCase())),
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
	];
	return (
		<>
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
					<Button type="primary" onClick={onNew}>
						＋ 新建评审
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
						scroll={{ x: 660 }}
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

function Workbench() {
	const [tasks, setTasks] = useState(null);
	const [route, setRoute] = useState(loadRoute);
	const [draft, setDraft] = useState(null);
	const [step, setStep] = useState("intake");
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [creating, setCreating] = useState(false);
	const [form] = Form.useForm();
	const saved = tasks?.find((task) => task.id === draft?.id);
	const dirty = Boolean(draft && saved && draft !== saved);

	async function load() {
		setError("");
		try {
			setTasks(await api());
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
		setDraft(task);
		setStep(nextStep);
		setNotice("");
		setError("");
	}
	function changeStep(next) {
		if (busy || next === step) return;
		history.pushState(null, "", taskUrl(draft.id, next));
		setStep(next);
		setNotice("");
	}
	async function save() {
		if (busy || !dirty) return;
		if (draft.controls.some((control) => !control.process.trim())) {
			setError("请在工序清单填写工序名称");
			return;
		}
		if (!draft.title.trim()) {
			setError("请在资料归集填写项目名称");
			return;
		}
		if (draft.clauses.some((clause) => !clause.item.trim())) {
			setError("请在条款识别补全检验项目");
			return;
		}
		setBusy(true);
		setError("");
		try {
			const result = await api("/" + encodeURIComponent(draft.id), request("PATCH", draft));
			setTasks((items) => items.map((item) => (item.id === result.id ? result : item)));
			setDraft(result);
			setRoute({ id: result.id, step });
			setNotice("草稿已保存");
		} catch (error) {
			setError(error.message);
		} finally {
			setBusy(false);
		}
	}
	async function create(values) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const result = await api("", request("POST", values));
			setTasks((items) => [result, ...items]);
			history.pushState(null, "", taskUrl(result.id, "intake"));
			setRoute({ id: result.id, step: "intake" });
			setCreating(false);
		} catch (error) {
			setError(error.message);
		} finally {
			setBusy(false);
		}
	}
	function change(task) {
		if (!busy) {
			setDraft(task);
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
							{step === "controls" && (
								<Button
									disabled={!draft.controls.length || draft.controls.some((control) => !control.process.trim())}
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
							<Intake task={draft} onChange={change} />
						) : step === "clauses" ? (
							<Clauses task={draft} onChange={change} />
						) : draft.clauses.length ? (
							<Detail task={draft} step={step} onChange={change} />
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
