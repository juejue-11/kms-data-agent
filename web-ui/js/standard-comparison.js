// 标准比对结果只接收服务端结构化数据，并通过 DOM 节点渲染，避免把回答内容当作 HTML 执行。
(function installStandardComparison(global) {
	const STATUS_LABELS = Object.freeze({
		difference: "差异",
		match: "一致",
		missing: "待补资料",
		not_comparable: "待确认",
	});
	const MAX_ROWS = 100;
	const MAX_MISSING = 50;

	function isRecord(value) {
		return typeof value === "object" && value !== null && !Array.isArray(value);
	}

	function textValue(value) {
		return typeof value === "string" ? value.trim() : "";
	}

	function normalizeStandardComparison(value) {
		if (!isRecord(value)) return null;
		const rawRows = Array.isArray(value.rows) ? value.rows : [];
		const rows = rawRows
			.slice(0, MAX_ROWS)
			.map((row) => {
				if (!isRecord(row)) return null;
				const item = textValue(row.item);
				if (!item) return null;
				const status = Object.hasOwn(STATUS_LABELS, row.status) ? row.status : "not_comparable";
				return {
					item,
					customer: textValue(row.customer),
					reference: textValue(row.reference),
					referenceLabel: textValue(row.referenceLabel).replace(/^参考值$/, "对照值"),
					status,
					difference: textValue(row.difference),
					evidenceIds: Array.isArray(row.evidenceIds)
						? [
								...new Set(
									row.evidenceIds.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()),
								),
							]
						: [],
				};
			})
			.filter(Boolean);
		const missing = Array.isArray(value.missing)
			? [...new Set(value.missing.map(textValue).filter(Boolean))].slice(0, MAX_MISSING)
			: [];
		return rows.length || missing.length ? { rows, missing } : null;
	}

	function appendText(parent, value, fallback = "未提供") {
		parent.appendChild(document.createTextNode(value || fallback));
	}

	function appendCitationLinks(parent, evidenceIds, sources, invalidIds, sourceTitle) {
		const byId = new Map(
			(Array.isArray(sources) ? sources : [])
				.filter((source) => isRecord(source) && typeof source.evidenceId === "string")
				.map((source) => [source.evidenceId, source]),
		);
		for (const id of evidenceIds) {
			if (invalidIds.has(id) || !byId.has(id)) continue;
			const button = document.createElement("button");
			button.type = "button";
			button.className = "citation-link standard-comparison-citation";
			button.dataset.evidenceId = id;
			button.dataset.previewEvidence = "true";
			button.textContent = "引用";
			button.title = typeof sourceTitle === "function" ? sourceTitle(byId.get(id)) : "查看引用材料";
			button.setAttribute("aria-label", `查看引用材料：${button.title}`);
			parent.appendChild(button);
		}
	}

	function appendStatus(parent, status) {
		const node = document.createElement("span");
		node.className = "standard-comparison-status";
		node.dataset.status = status;
		const dot = document.createElement("span");
		dot.className = "standard-comparison-status-dot";
		dot.setAttribute("aria-hidden", "true");
		const label = document.createElement("span");
		label.textContent = STATUS_LABELS[status];
		node.append(dot, label);
		parent.appendChild(node);
	}

	function countRows(rows, status) {
		return rows.filter((row) => row.status === status).length;
	}

	function appendCount(parent, count, label, status) {
		if (!count) return;
		const item = document.createElement("span");
		item.className = "standard-comparison-count";
		item.dataset.status = status;
		item.textContent = `${count} 项${label}`;
		parent.appendChild(item);
	}

	function toCopyText(value, { sources = [], sourceTitle, invalidIds = [] } = {}) {
		const comparison = normalizeStandardComparison(value) || { rows: [], missing: [] };
		const lines = ["标准差异清单"];
		for (const row of comparison.rows) {
			const reference = row.reference || "未提供";
			const difference = row.difference ? `\t差异：${row.difference}` : "";
			lines.push(
				`${row.item}\t客户要求：${row.customer || "未提供"}\t对照值：${reference}\t状态：${STATUS_LABELS[row.status]}${difference}`,
			);
		}
		if (comparison.missing.length) lines.push(`待补资料：${comparison.missing.join("；")}`);
		const invalid = new Set(invalidIds);
		const sourceMap = new Map(
			(Array.isArray(sources) ? sources : [])
				.filter(
					(source) => isRecord(source) && typeof source.evidenceId === "string" && !invalid.has(source.evidenceId),
				)
				.map((source) => [source.evidenceId, source]),
		);
		const evidenceIds = [...new Set(comparison.rows.flatMap((row) => row.evidenceIds))];
		const labels = evidenceIds
			.map((id) => sourceMap.get(id))
			.filter(Boolean)
			.map((source) => (typeof sourceTitle === "function" ? sourceTitle(source) : "引用材料"));
		if (labels.length) lines.push(`对照依据：${[...new Set(labels)].join("；")}`);
		return lines.join("\n");
	}

	function render(value, { sources = [], citationValidation, sourceTitle } = {}) {
		const comparison = normalizeStandardComparison(value);
		if (!comparison) return null;
		const invalidIds = new Set(
			Array.isArray(citationValidation?.invalidIds)
				? citationValidation.invalidIds.filter((id) => typeof id === "string")
				: [],
		);
		const root = document.createElement("section");
		root.className = "standard-comparison";
		root.dataset.copyText = toCopyText(comparison, {
			sources,
			sourceTitle,
			invalidIds: [...invalidIds],
		});
		root.setAttribute("aria-label", "标准差异清单");

		const header = document.createElement("header");
		header.className = "standard-comparison-header";
		const headingGroup = document.createElement("div");
		header.appendChild(headingGroup);
		const title = document.createElement("h3");
		title.className = "standard-comparison-title";
		title.textContent = "标准差异清单";
		headingGroup.appendChild(title);
		const counts = document.createElement("div");
		counts.className = "standard-comparison-counts";
		appendCount(counts, countRows(comparison.rows, "difference"), "差异", "difference");
		appendCount(counts, countRows(comparison.rows, "match"), "一致", "match");
		appendCount(counts, countRows(comparison.rows, "missing"), "待补资料", "missing");
		appendCount(counts, countRows(comparison.rows, "not_comparable"), STATUS_LABELS.not_comparable, "not_comparable");
		if (counts.childElementCount) headingGroup.appendChild(counts);
		const copyButton = document.createElement("button");
		copyButton.type = "button";
		copyButton.className = "standard-comparison-copy";
		copyButton.dataset.copyStandardComparison = "true";
		copyButton.textContent = "复制清单";
		copyButton.setAttribute("aria-label", "复制标准差异清单");
		header.appendChild(copyButton);
		root.appendChild(header);

		if (comparison.rows.length) {
			const relations = document.createElement("div");
			relations.className = "standard-comparison-relations";
			relations.setAttribute("role", "list");
			for (const row of comparison.rows) {
				const relation = document.createElement("article");
				relation.className = "standard-comparison-relation";
				relation.dataset.status = row.status;
				relation.setAttribute("role", "listitem");

				const relationHeader = document.createElement("div");
				relationHeader.className = "standard-comparison-relation-header";
				const item = document.createElement("h4");
				item.className = "standard-comparison-item";
				item.textContent = row.item;
				relationHeader.appendChild(item);
				const statusLine = document.createElement("div");
				statusLine.className = "standard-comparison-status-line";
				appendStatus(statusLine, row.status);
				const rowCitations = document.createElement("span");
				rowCitations.className = "standard-comparison-citations";
				appendCitationLinks(rowCitations, row.evidenceIds, sources, invalidIds, sourceTitle);
				if (rowCitations.childElementCount) statusLine.appendChild(rowCitations);
				relationHeader.appendChild(statusLine);
				relation.appendChild(relationHeader);

				const flow = document.createElement("div");
				flow.className = "standard-comparison-relation-flow";
				const customer = document.createElement("div");
				customer.className = "standard-comparison-relation-field";
				const customerLabel = document.createElement("span");
				customerLabel.className = "standard-comparison-field-label";
				customerLabel.textContent = "客户要求";
				const customerValue = document.createElement("strong");
				customerValue.className = "standard-comparison-field-value";
				appendText(customerValue, row.customer);
				customer.append(customerLabel, customerValue);
				flow.appendChild(customer);

				const arrow = document.createElement("span");
				arrow.className = "standard-comparison-relation-arrow";
				arrow.setAttribute("aria-hidden", "true");
				arrow.textContent = "→";
				flow.appendChild(arrow);

				const reference = document.createElement("div");
				reference.className = "standard-comparison-relation-field";
				const referenceLabel = document.createElement("span");
				referenceLabel.className = "standard-comparison-field-label";
				referenceLabel.textContent = row.referenceLabel || "对照值";
				const referenceValue = document.createElement("strong");
				referenceValue.className = "standard-comparison-field-value";
				appendText(referenceValue, row.reference);
				reference.append(referenceLabel, referenceValue);
				flow.appendChild(reference);
				relation.appendChild(flow);

				const comparisonResult = document.createElement("div");
				comparisonResult.className = "standard-comparison-relation-result";
				if (row.difference) {
					const differenceText = document.createElement("div");
					differenceText.className = "standard-comparison-difference";
					differenceText.textContent = row.difference;
					comparisonResult.appendChild(differenceText);
				}
				if (comparisonResult.childElementCount) relation.appendChild(comparisonResult);
				relations.appendChild(relation);
			}
			root.appendChild(relations);
		}

		if (comparison.missing.length) {
			const missingSection = document.createElement("section");
			missingSection.className = "standard-comparison-missing";
			const missingHeading = document.createElement("h4");
			missingHeading.textContent = "待补资料";
			missingSection.appendChild(missingHeading);
			const missingList = document.createElement("ul");
			for (const item of comparison.missing) {
				const listItem = document.createElement("li");
				listItem.textContent = item;
				missingList.appendChild(listItem);
			}
			missingSection.appendChild(missingList);
			root.appendChild(missingSection);
		}

		return root;
	}

	global.PcbStandardComparison = Object.freeze({ normalize: normalizeStandardComparison, render, toCopyText });
})(window);
