import type { KnowledgeSummary } from "../contracts/protocol.ts";

// 同轮可并行检索或重试。按调用标识去重，避免后一次空结果覆盖前一次命中。
export class KnowledgeTracker {
	private readonly pending = new Set<string>();
	private readonly completed = new Set<string>();
	private readonly sourceIds = new Set<string>();
	private readonly warningCodes = new Set<string>();

	private failures = 0;
	private degraded = false;

	observe(type: string, payload: unknown): KnowledgeSummary | undefined {
		if (type !== "tool_started" && type !== "tool_completed") return;
		const item = payload as Record<string, unknown>;
		if (item.toolName !== "search_knowledge_base" || typeof item.toolCallId !== "string") return;
		const id = item.toolCallId;
		if (this.completed.has(id)) return;
		if (type === "tool_started" && this.pending.has(id)) return;
		if (type === "tool_started") this.pending.add(id);
		else {
			this.pending.delete(id);
			this.completed.add(id);
			if (item.isError || !["ok", "no_results", "degraded"].includes(String(item.status))) {
				this.failures++;
			} else {
				this.degraded ||= item.status === "degraded" || Boolean(item.warningCode);
				if (Array.isArray(item.sourceIds))
					for (const id of item.sourceIds) if (typeof id === "string") this.sourceIds.add(id);
				if (typeof item.warningCode === "string") this.warningCodes.add(item.warningCode);
			}
		}
		return this.snapshot();
	}
	snapshot(): KnowledgeSummary {
		const attempts = this.pending.size + this.completed.size;
		const status = !attempts
			? "not_run"
			: this.pending.size
				? "searching"
				: this.failures === attempts
					? "failed"
					: this.degraded || this.failures
						? "partial"
						: this.sourceIds.size
							? "matched"
							: "empty";
		return {
			status,
			attempts,
			hits: this.sourceIds.size,
			failures: this.failures,
			sourceIds: [...this.sourceIds],
			warningCodes: [...this.warningCodes],
		};
	}
}

// 未收到工具结束事件时保留已知的命中数，不能推算其余调用的结果。
export function endKnowledge(summary: KnowledgeSummary | undefined) {
	return summary?.status === "searching" ? { ...summary, status: "interrupted" as const } : summary;
}
