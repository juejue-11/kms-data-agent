// 工作台四步分组，切换时使用组内首个原始阶段，报告沿用八章。
export const phases = [
	{ label: "受理与围堵", stages: ["D1", "D2", "D3"] },
	{ label: "根因分析", stages: ["D4"] },
	{ label: "改善与验证", stages: ["D5", "D6"] },
	{ label: "预防与结案", stages: ["D7", "D8"] },
];

export function phaseIndex(stage) {
	return phases.findIndex((phase) => phase.stages.includes(stage));
}

export function stageName(stage) {
	return phases[phaseIndex(stage)]?.label || "处理中";
}

// 已签发报告、已完成改善均不能单独作为结案依据。
export function isClosed(item) {
	const c = item?.closure;
	return c?.status === "closed" && c.validation === true && c.prevention === true && c.reportIssued === true;
}

export function needsVerification(item) {
	return phaseIndex(item?.stage) === phaseIndex("D5") && item?.closure?.validation !== true;
}

export function progressLabel(item) {
	if (isClosed(item)) return "已结案";
	if (item?.closure?.validation === true) return "效果已验证";
	if (needsVerification(item)) return "效果待验证";
	return "进行中";
}
