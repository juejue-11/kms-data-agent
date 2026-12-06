import type { CaseReport, ComplaintCase } from "../../../app/cases/types.ts";

export function reportPaper(
	record: ComplaintCase,
	report: CaseReport | null,
	state?: { hideInternal?: boolean },
): string;

export function reportChecks(record: ComplaintCase): string[];
