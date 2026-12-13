import React from "react";
import { Button, ConfigProvider, Input, Select, Tag } from "antd";

const DECISION_LABELS = {
	pending: "待核对",
	missing: "待补",
	match: "一致",
	difference: "差异",
};

// 将空值统一转成可安全展示的文本，避免把内部空状态暴露给界面。
function text(value) {
	return value === null || value === undefined ? "" : String(value);
}

function decisionLabel(value) {
	return DECISION_LABELS[value] || DECISION_LABELS.pending;
}

// 所有编辑都通过同一入口回写任务，保留未编辑字段，保存时由服务器更新版本。
function updateTask(task, onChange, patch) {
	onChange?.({
		...task,
		...patch,
	});
}

function ClauseRail({ clauses, selectedId, onSelect }) {
	return (
		<aside className="mk-review-clause-rail" aria-label="评审条款">
			<div className="mk-review-rail-heading">
				<strong>评审条款</strong>
				<span>{clauses.length}</span>
			</div>
			{clauses.length ? (
				<div className="mk-review-clause-list">
					{clauses.map((clause) => (
						<button
							className={"mk-review-clause-item" + (clause.id === selectedId ? " is-active" : "")}
							key={clause.id}
							type="button"
							onClick={() => onSelect(clause.id)}
						>
							<span>{text(clause.item) || "未命名条款"}</span>
							<em>{decisionLabel(clause.decision)}</em>
						</button>
					))}
				</div>
			) : (
				<div className="mk-review-empty-rail">暂无评审条款</div>
			)}
		</aside>
	);
}

function DecisionPicker({ value, onChange }) {
	return (
		<div className="mk-review-decision-picker" role="group" aria-label="核对结论">
			{Object.entries(DECISION_LABELS).map(([key, label]) => (
				<button
					className={"mk-review-decision" + (value === key ? " is-active" : "")}
					key={key}
					type="button"
					onClick={() => onChange(key)}
				>
					{label}
				</button>
			))}
		</div>
	);
}

function CompareView({ task, onChange }) {
	const clauses = Array.isArray(task?.clauses) ? task.clauses : [];
	const [selectedId, setSelectedId] = React.useState(clauses[0]?.id);
	const selected = clauses.find((clause) => clause.id === selectedId) || clauses[0];

	React.useEffect(() => {
		if (!clauses.some((clause) => clause.id === selectedId)) setSelectedId(clauses[0]?.id);
	}, [clauses, selectedId]);

	if (!selected) {
		return (
			<section className="mk-review-empty-state" aria-label="条款识别结果">
				<h2>暂无评审条款</h2>
				<p>请先完成条款识别。</p>
			</section>
		);
	}

	const patchClause = (patch) => {
		const nextClauses = clauses.map((clause) => (clause.id === selected.id ? { ...clause, ...patch } : clause));
		updateTask(task, onChange, { clauses: nextClauses });
	};

	return (
		<div className="mk-review-compare-layout">
			<ClauseRail clauses={clauses} selectedId={selected.id} onSelect={setSelectedId} />
			<section className="mk-review-compare-panel" aria-label={text(selected.item) || "条款复核"}>
				<div className="mk-review-compare-values">
					<div className="mk-review-value-block">
						<span className="mk-review-field-label">客户规格摘录</span>
						<strong>{text(selected.customer) || "待补客户要求"}</strong>
					</div>
					<div className="mk-review-value-block">
						<span className="mk-review-field-label">内部 MI</span>
						<Input
							aria-label="内部 MI"
							value={text(selected.reference)}
							placeholder="填写内部对照值"
							onChange={(event) => patchClause({ reference: event.target.value, decision: "pending" })}
						/>
					</div>
				</div>
				<div className="mk-review-source-row">
					<span>{text(selected.source) || "资料待补"}</span>
					{selected.decision === "missing" && <Tag color="gold">受控原件待提供</Tag>}
				</div>
				<div className="mk-review-conclusion-row">
					<div>
						<span className="mk-review-field-label">差异结论</span>
						<DecisionPicker value={selected.decision || "pending"} onChange={(decision) => patchClause({ decision })} />
					</div>
					<div className="mk-review-note-field">
						<span className="mk-review-field-label">核对备注</span>
						<Input
							aria-label="核对备注"
							value={text(selected.note)}
							placeholder="记录核对结果"
							onChange={(event) => patchClause({ note: event.target.value })}
						/>
					</div>
				</div>
			</section>
		</div>
	);
}

function ProcessNodes({ controls, selectedIndex, onSelect }) {
	return (
		<div className="mk-review-process-flow" role="list" aria-label="工序流程">
			{controls.length ? (
				controls.map((control, index) => (
					<React.Fragment key={index}>
						{index > 0 && (
							<span className="mk-review-process-arrow" aria-hidden="true">
								→
							</span>
						)}
						<button
							className={"mk-review-process-node" + (selectedIndex === index ? " is-active" : "")}
							type="button"
							onClick={() => onSelect(index)}
						>
							{text(control.process) || "未填写工序"}
						</button>
					</React.Fragment>
				))
			) : (
				<span className="mk-review-process-empty">暂无工序</span>
			)}
		</div>
	);
}

function ControlEditor({ control, clauses, onPatch, onDelete }) {
	const patch = (field, value) => onPatch({ [field]: value });
	const linkedClause = clauses.find((clause) => clause.id === control.clauseId);
	return (
		<article className="mk-review-control-editor">
			<div className="mk-review-control-editor-heading">
				<Select
					aria-label="关联条款"
					value={control.clauseId || undefined}
					placeholder="关联条款"
					options={clauses.map((clause) => ({ value: clause.id, label: text(clause.item) || "未命名条款" }))}
					onChange={(value) => patch("clauseId", value)}
				/>
				<Button danger type="text" onClick={onDelete}>
					删除
				</Button>
			</div>
			<div className="mk-review-control-linked-clause">
				<div>
					<span>客户摘录</span>
					<strong>{text(linkedClause?.customer) || "待补客户要求"}</strong>
				</div>
				<div>
					<span>条款来源</span>
					<strong>{text(linkedClause?.source) || "资料待补"}</strong>
				</div>
			</div>
			<div className="mk-review-control-grid">
				<label>
					<span>工序</span>
					<Input
						value={text(control.process)}
						placeholder="填写工序"
						onChange={(event) => patch("process", event.target.value)}
					/>
				</label>
				<label>
					<span>检验方法</span>
					<Input
						value={text(control.method)}
						placeholder="填写方法"
						onChange={(event) => patch("method", event.target.value)}
					/>
				</label>
				<label>
					<span>检验频次</span>
					<Input
						value={text(control.frequency)}
						placeholder="填写频次"
						onChange={(event) => patch("frequency", event.target.value)}
					/>
				</label>
				<label>
					<span>过程控制限</span>
					<Input
						value={text(control.limit)}
						placeholder="填写控制限"
						onChange={(event) => patch("limit", event.target.value)}
					/>
				</label>
				<label>
					<span>超差处置</span>
					<Input
						value={text(control.disposition)}
						placeholder="填写处置"
						onChange={(event) => patch("disposition", event.target.value)}
					/>
				</label>
				<label>
					<span>AOI 设备阈值</span>
					<Input
						value={text(control.aoi)}
						placeholder="填写阈值"
						onChange={(event) => patch("aoi", event.target.value)}
					/>
				</label>
			</div>
		</article>
	);
}

function ControlsView({ task, onChange }) {
	const clauses = Array.isArray(task?.clauses) ? task.clauses : [];
	const controls = Array.isArray(task?.controls) ? task.controls : [];
	const [selectedIndex, setSelectedIndex] = React.useState(0);

	React.useEffect(() => {
		if (selectedIndex >= controls.length) setSelectedIndex(Math.max(controls.length - 1, 0));
	}, [controls.length, selectedIndex]);

	const patchControl = (index, patch) => {
		updateTask(task, onChange, {
			controls: controls.map((control, controlIndex) => (controlIndex === index ? { ...control, ...patch } : control)),
		});
	};
	const deleteControl = (index) => {
		updateTask(task, onChange, { controls: controls.filter((_, controlIndex) => controlIndex !== index) });
		setSelectedIndex(Math.max(index - 1, 0));
	};
	const addControl = (process = "") => {
		const control = {
			clauseId: clauses[0].id,
			process,
			method: "",
			frequency: "",
			disposition: "",
			limit: "",
			aoi: "",
		};
		updateTask(task, onChange, { controls: [...controls, control] });
		setSelectedIndex(controls.length);
	};

	const selectedControl = controls[selectedIndex];
	return (
		<section className="mk-review-controls-panel" aria-label="工序检验控制清单">
			<ProcessNodes controls={controls} selectedIndex={selectedIndex} onSelect={setSelectedIndex} />
			<div className="mk-review-control-summary">
				<div>
					<h2>{text(selectedControl?.process) || "工序检查项"}</h2>
					{!selectedControl && <Tag color="gold">待填写</Tag>}
				</div>
				<Button type="primary" onClick={() => addControl()}>
					新增工序
				</Button>
			</div>
			<div className="mk-review-control-list">
				{selectedControl ? (
					<ControlEditor
						control={selectedControl}
						clauses={clauses}
						onPatch={(patch) => patchControl(selectedIndex, patch)}
						onDelete={() => deleteControl(selectedIndex)}
					/>
				) : null}
			</div>
		</section>
	);
}

export function Detail({ task = {}, step = "compare", onChange }) {
	return (
		<ConfigProvider
			theme={{
				token: {
					colorPrimary: "#6750cc",
					borderRadius: 8,
					fontFamily: 'Inter, "PingFang SC", "Microsoft YaHei", sans-serif',
				},
			}}
		>
			<div className="mk-review-detail">
				{step === "controls" ? (
					<ControlsView task={task} onChange={onChange} />
				) : (
					<CompareView task={task} onChange={onChange} />
				)}
			</div>
		</ConfigProvider>
	);
}

export default Detail;
