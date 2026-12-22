import React from "react";
import { Button, Input, Select, Tag } from "antd";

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

function machineSuggestion(task, clauseId) {
	return (Array.isArray(task?.suggestions) ? task.suggestions : []).find((suggestion) => suggestion.clauseId === clauseId);
}

function hasMachineException(task, clause) {
	const suggestion = machineSuggestion(task, clause.id);
	return ["difference", "missing"].includes(suggestion?.decision);
}

function isPriorityClause(task, clause) {
	const suggestion = machineSuggestion(task, clause.id);
	if (clause.decision === "difference" || clause.decision === "missing") return true;
	if (suggestion?.decision === "difference" || suggestion?.decision === "missing") return true;
	if (clause.decision === "pending" && suggestion?.decision === "match") return false;
	return clause.decision !== "match";
}

// 所有编辑都通过同一入口回写任务，保留未编辑字段，保存时由服务器更新版本。
function updateTask(task, onChange, patch) {
	onChange?.({
		...task,
		...patch,
	});
}

function ClauseRail({ task, clauses, selectedId, onSelect }) {
	const priority = clauses
		.filter((clause) => isPriorityClause(task, clause))
		.sort((left, right) => {
			const rank = (clause) => {
				const machineDecision = machineSuggestion(task, clause.id)?.decision;
				if (clause.decision === "difference" || machineDecision === "difference") return 0;
				if (clause.decision === "missing" || machineDecision === "missing") return 1;
				if (clause.decision === "pending") return 2;
				return 3;
			};
			return rank(left) - rank(right);
		});
	const matches = clauses.filter((clause) => !isPriorityClause(task, clause));
	const renderItem = (clause) => (
		<button
			className={"mk-review-clause-item" + (clause.id === selectedId ? " is-active" : "")}
			key={clause.id}
			type="button"
			onClick={() => onSelect(clause.id)}
		>
			<span>
				{hasMachineException(task, clause) && <i className="mk-review-machine-dot" aria-label="机器提示异常" />}
				{text(clause.item) || "未命名条款"}
			</span>
			<em className={"is-" + (clause.decision || "pending")}>{decisionLabel(clause.decision)}</em>
		</button>
	);
	return (
		<aside className="mk-review-clause-rail" aria-label="评审条款">
			<div className="mk-review-rail-heading">
				<strong>评审条款</strong>
				<span>{clauses.length}</span>
			</div>
			{clauses.length ? (
				<>
					<div className="mk-review-rail-section">
						<span>优先处理</span>
						<strong>{priority.length}</strong>
					</div>
					<div className="mk-review-clause-list">{priority.map(renderItem)}</div>
					{matches.length ? (
						<details className="mk-review-match-group">
							<summary>
								<span>一致条款</span>
								<em>{matches.length}</em>
							</summary>
							<div className="mk-review-clause-list">{matches.map(renderItem)}</div>
						</details>
					) : null}
				</>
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

function MachineSuggestion({ suggestion }) {
	return (
		<section className="mk-review-machine-suggestion" aria-label="机器建议">
			<div className="mk-review-machine-heading">
				<strong>机器建议</strong>
				<span>仅供人工核对</span>
			</div>
			{suggestion ? (
				<div className="mk-review-machine-grid">
					<div>
						<span>机器结论</span>
						<strong>{decisionLabel(suggestion.decision)}</strong>
					</div>
					<div>
						<span>风险</span>
						<strong>{text(suggestion.risk) || "未给出"}</strong>
					</div>
					<div>
						<span>建议动作</span>
						<strong>{text(suggestion.action) || "未给出"}</strong>
					</div>
					<div>
						<span>证据</span>
						<p>{text(suggestion.evidence) || "未给出"}</p>
					</div>
				</div>
			) : (
				<p className="mk-review-no-suggestion">点击「开始智能审查」获取建议。</p>
			)}
		</section>
	);
}

function AgentQuestion({ onAsk, busy }) {
	const [question, setQuestion] = React.useState("");
	const [answer, setAnswer] = React.useState("");

	async function submit() {
		const value = question.trim();
		if (!value || busy) return;
		const result = await onAsk?.(value);
		if (result?.answer) {
			setAnswer(result.answer);
			setQuestion("");
		}
	}

	return (
		<section className="mk-review-agent-question" aria-label="追问 Agent">
			<div className="mk-review-machine-heading">
				<strong>追问 Agent</strong>

			</div>
			<div className="mk-review-agent-question-row">
				<Input.TextArea
					value={question}
					maxLength={1000}
					autoSize={{ minRows: 2, maxRows: 5 }}
					placeholder="例如：这条差异需要补哪份受控原件？"
					onChange={(event) => setQuestion(event.target.value)}
					onPressEnter={(event) => {
						if (event.ctrlKey || event.metaKey) {
							event.preventDefault();
							void submit();
						}
					}}
				/>
				<Button type="primary" loading={busy} disabled={!question.trim()} onClick={submit}>
					发送
				</Button>
			</div>
			{answer ? <div className="mk-review-agent-answer">{answer}</div> : null}
		</section>
	);
}

function CompareView({ task, onChange, onAsk, busy }) {
	const clauses = Array.isArray(task?.clauses) ? task.clauses : [];
	const firstPriority = clauses.find(c=>hasMachineException(task,c)) || clauses.find((clause) => isPriorityClause(task, clause)) || clauses[0];
	const [selectedId, setSelectedId] = React.useState(firstPriority?.id);
	const selected = clauses.find((clause) => clause.id === selectedId) || clauses[0];

	React.useEffect(() => {
		if (!clauses.some((clause) => clause.id === selectedId)) {
			setSelectedId(clauses.find((clause) => isPriorityClause(task, clause))?.id || clauses[0]?.id);
		}
	}, [clauses, selectedId, task]);

	if (!selected) {
		return (
			<>
				<section className="mk-review-empty-state" aria-label="条款识别结果">
					<h2>暂无评审条款</h2>
					<p>请先完成条款识别。</p>
				</section>
				<AgentQuestion onAsk={onAsk} busy={busy} />
			</>
		);
	}

	const patchClause = (patch) => {
		const nextClauses = clauses.map((clause) => (clause.id === selected.id ? { ...clause, ...patch } : clause));
		updateTask(task, onChange, { clauses: nextClauses });
	};

	return (
		<div className="mk-review-compare-layout">
			<ClauseRail task={task} clauses={clauses} selectedId={selected.id} onSelect={setSelectedId} />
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
					<span className="mk-review-source-label">依据来源</span>
					<strong>{text(selected.source) || "资料待补"}</strong>
					{selected.decision === "missing" && <Tag color="gold">受控原件待提供</Tag>}
				</div>
				<div className="mk-review-conclusion-row">
					<div>
						<span className="mk-review-field-label">复核结论</span>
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
				<MachineSuggestion suggestion={machineSuggestion(task, selected.id)} />
				<AgentQuestion onAsk={onAsk} busy={busy} />
			</section>
		</div>
	);
}

function ProcessNodes({ controls, selectedIndex, onSelect, onAdd }) {
	return (
		<div className="mk-review-process-flow" aria-label="工序流程">
			<div className="mk-review-process-toolbar">
				<div>
					<strong>工序</strong>
					<span>{controls.length} 项</span>
				</div>
				<Button size="small" onClick={onAdd}>
					新增工序
				</Button>
			</div>
			{controls.length ? (
				<div className="mk-review-process-list" role="list">
					{controls.map((control, index) => (
						<button
							className={"mk-review-process-node" + (selectedIndex === index ? " is-active" : "")}
							key={index}
							type="button"
							onClick={() => onSelect(index)}
						>
							{text(control.process) || "未填写工序"}
						</button>
					))}
				</div>
			) : (
				<span className="mk-review-process-empty">尚未建立工序</span>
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
				<label className="mk-review-control-field mk-review-control-process-field">
					<span>工序</span>
					<Input
						value={text(control.process)}
						placeholder="填写工序"
						onChange={(event) => patch("process", event.target.value)}
					/>
				</label>
				<label className="mk-review-control-field">
					<span>依据条款</span>
					<Select
						aria-label="关联条款"
						value={control.clauseId || undefined}
						placeholder="选择条款"
						options={clauses.map((clause) => ({ value: clause.id, label: text(clause.item) || "未命名条款" }))}
						onChange={(value) => patch("clauseId", value)}
					/>
				</label>
				<Button danger type="text" onClick={onDelete}>
					删除
				</Button>
			</div>
			<div className="mk-review-control-source">
				<span>来源</span>
				<strong>{text(linkedClause?.source) || "资料待补"}</strong>
			</div>
			<div className="mk-review-control-grid">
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
		if (!clauses.length) return;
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
			<ProcessNodes controls={controls} selectedIndex={selectedIndex} onSelect={setSelectedIndex} onAdd={() => addControl()} />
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

export function Detail({ task = {}, step = "compare", onChange, onAsk, busy }) {
	return (
		<div className="mk-review-detail">
			{step === "controls" ? (
				<>
					<ControlsView task={task} onChange={onChange} />
					<AgentQuestion onAsk={onAsk} busy={busy} />
				</>
			) : (
				<CompareView task={task} onChange={onChange} onAsk={onAsk} busy={busy} />
			)}
		</div>
	);
}

export default Detail;
