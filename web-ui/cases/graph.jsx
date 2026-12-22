import React from "react";
import { createRoot } from "react-dom/client";
import { Badge, Button, ConfigProvider, Popover } from "antd";

// 关系图只消费案件工作台已经保存的字段，不在组件内补造案件事实。
function normalizeCase(item) {
	return {
		...item,
		occurrence: Array.isArray(item?.occurrence) ? item.occurrence : [],
		escape: Array.isArray(item?.escape) ? item.escape : [],
	};
}

function CaseTabs({ cases, selectedId, onSelect }) {
	return (
		<div className="mk-graph-case-tabs" role="group" aria-label="客诉案件">
			{cases.map((item) => {
				const active = item.id === selectedId;
				return (
					<button
						key={item.id}
						type="button"
						aria-pressed={active}
						className={"mk-graph-case-tab" + (active ? " is-active" : "")}
						onClick={() => onSelect?.(item.id)}
					>
						<strong>
							{item.customer} · {item.title}
						</strong>
						<span>{item.status || "待处理"}</span>
					</button>
				);
			})}
		</div>
	);
}

function EvidenceNode({ item, node, side, isEnd, onOpen }) {
	const content = (
		<div className="mk-graph-popover">
			{node.detail && <p>{node.detail}</p>}
			{node.evidenceId && (
				<Button type="link" onClick={() => onOpen(item.id, node.evidenceId)}>
					打开证据
				</Button>
			)}
		</div>
	);
	return (
		<>
			<Popover trigger="click" placement={side === "occurrence" ? "right" : "left"} content={content}>
				<button type="button" className={"mk-graph-node" + (isEnd ? " is-end" : "")}>
					<span className="mk-graph-node-dot" aria-hidden="true" />
					<span>{node.label}</span>
					<span className="mk-graph-node-mark" aria-hidden="true">
						›
					</span>
				</button>
			</Popover>
			{!isEnd && (
				<div className="mk-graph-flow" aria-hidden="true">
					<span>⌄</span>
				</div>
			)}
		</>
	);
}

function CauseColumn({ item, side, title, nodes, onOpen }) {
	return (
		<section className={"mk-graph-branch mk-graph-branch-" + side} aria-label={title}>
			<div className="mk-graph-branch-heading">
				<h2>{title}</h2>
				<Badge count={nodes.length} />
			</div>
			<div className="mk-graph-node-list">
				{nodes.length === 0 && <p>暂无原因记录</p>}
				{nodes.map((node, index) => (
					<EvidenceNode
						key={item.id + side + node.label + index}
						item={item}
						node={node}
						side={side}
						isEnd={index === nodes.length - 1}
						onOpen={onOpen}
					/>
				))}
			</div>
		</section>
	);
}

function FocusCard({ item, onOpen }) {
	const hasMeasurement = Boolean(item.spec || item.actual);
	return (
		<section className="mk-graph-focus" aria-label="缺陷中心">
			<div className="mk-graph-focus-card">
				<div className={"mk-graph-focus-image" + (item.photo ? " has-image" : "")}>
					{item.photo ? <img src={item.photo} alt={item.customer + " " + item.title} /> : <span>缺陷图片待补充</span>}
				</div>
				<div className="mk-graph-focus-body">
					<h2>{item.title}</h2>
					<p className="mk-graph-focus-customer">
						{item.customer} · 批次 {item.batch || "待确认"}
					</p>
					<div className={"mk-graph-focus-facts" + (hasMeasurement ? "" : " mk-graph-focus-facts-single")}>
						{hasMeasurement ? (
							<>
								<div>
									<span>规格</span>
									<strong>{item.spec || "待确认"}</strong>
								</div>
								<div>
									<span>实测</span>
									<strong className="is-alert">{item.actual || "待确认"}</strong>
								</div>
							</>
						) : (
							<div>
								<span>不良数量</span>
								<strong className="is-alert">{item.quantity || "待确认"}</strong>
							</div>
						)}
					</div>
					<Button type="primary" block onClick={() => onOpen?.(item.id)}>
						↗ 查看证据链
					</Button>
				</div>
			</div>
		</section>
	);
}

function GraphView({ cases, selectedId, onSelect, onOpen }) {
	const items = (cases || []).map(normalizeCase);
	const current = items.find((item) => item.id === selectedId) || items[0];
	if (!current) return <div className="mk-graph-empty">暂无客诉案件</div>;
	return (
		<ConfigProvider
			theme={{
				token: {
					colorPrimary: "#6750cc",
					borderRadius: 10,
					fontFamily: 'Inter, "PingFang SC", "Microsoft YaHei", sans-serif',
				},
			}}
		>
			<div className="mk-graph-shell">
				<header className="mk-graph-header">
					<div className="mk-graph-heading">
						<div className="mk-graph-mark" aria-hidden="true">
							⌁
						</div>
						<h1>根因关系图</h1>
					</div>
					<CaseTabs cases={items} selectedId={current.id} onSelect={onSelect} />
					{current.source ? (
						<Button href={current.source} target="_blank" rel="noreferrer">
							查看原件
						</Button>
					) : null}
				</header>
				<div className="mk-graph-workspace">
					<section className="mk-graph-board" aria-label={current.title + " 根因关系图"}>
						<svg className="mk-graph-connectors" viewBox="0 0 1000 590" preserveAspectRatio="none" aria-hidden="true">
							<path d="M232 295 C318 210 390 206 454 270" />
							<path d="M768 295 C682 210 610 206 546 270" />
						</svg>
						<CauseColumn item={current} side="occurrence" title="发生原因" nodes={current.occurrence} onOpen={onOpen} />
						<FocusCard item={current} onOpen={onOpen} />
						<CauseColumn item={current} side="escape" title="流出原因" nodes={current.escape} onOpen={onOpen} />
					</section>
				</div>
			</div>
		</ConfigProvider>
	);
}

export function mountGraph(element, options) {
	const root = createRoot(element);
	root.render(<GraphView {...options} />);
	return () => root.unmount();
}

export default GraphView;

// 助手与规格审查共用顶栏操作，沿用会话控制器的创建流程。
export function mountChatActions(element, onCreate) {
	createRoot(element).render(
		<ConfigProvider theme={{ token: { colorPrimary: "#6750cc", borderRadius: 8 } }}>
			<Button type="primary" onClick={onCreate}>
				＋ 新建对话
			</Button>
		</ConfigProvider>,
	);
}
export { mountAssistantTools } from "../AssistantTools.jsx";
