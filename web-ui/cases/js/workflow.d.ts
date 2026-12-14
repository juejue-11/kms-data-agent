import type { ComplaintCase } from "../../../app/cases/types.ts";
// 与浏览器共用案件阶段及闭环判断，不依赖页面环境。
export function stageName(stage: string): string;
export function phaseIndex(stage: string): number;
export function isClosed(item: Pick<ComplaintCase, "closure">): boolean;
export function needsVerification(item: Pick<ComplaintCase, "closure" | "stage">): boolean;
export function progressLabel(item: Pick<ComplaintCase, "closure" | "stage">): string;
