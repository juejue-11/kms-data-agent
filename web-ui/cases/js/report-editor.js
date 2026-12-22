import { buildDraft, draftWarnings, recommendedType } from "./report-draft.js";

const labels = { initial: "客诉初步回复", analysis: "质量分析报告", "8d": "完整 8D 报告" };
// 每个案件和类型各存一份会话草稿，切换历史时不覆盖在编内容。
const drafts = new Map();
const mediaPath = (record, image) =>
	`/api/cases/${encodeURIComponent(record.id)}/attachments/${encodeURIComponent(image.attachmentId)}/page-media/${encodeURIComponent(image.name)}?page=${image.page}`;
export function reportEditor(record, state, e, legacy) {
	const recommended = recommendedType(record);
	let work = drafts.get(record.id);
	if (!work || (!work.dirty && work.updatedAt !== record.updatedAt)) {
		work = { type: recommended, updatedAt: record.updatedAt, byType: {}, dirty: false };
		drafts.set(record.id, work);
	}
	const saved = record.reports.find((r) => r.id === state.reportId);
	work.byType[work.type] ??= buildDraft(record, work.type);
	const draft = work.byType[work.type];
	const doc = saved || draft;
	const menu = (id, label, body) =>
		`<button class="desk-tool" style="anchor-name:--${id}" popovertarget="${id}">${label} ⌄</button><div popover class="desk-menu writing-menu" style="position-anchor:--${id}" id="${id}">${body}</div>`;
	const versions = [...record.reports]
		.reverse()
		.map(
			(r) =>
				`<button data-write="history" data-id="${e(r.id)}">${e(r.title)}<small>${new Date(r.createdAt).toLocaleString("zh-CN")}</small></button>`,
		)
		.join("");
	const history = menu(
		"versions",
		"历史版本",
		`<button data-write="history">当前草稿</button>${versions || "<p>暂无保存版本</p>"}${(saved?.exports || []).map((file) => `<a href="/api/cases/${encodeURIComponent(record.id)}/reports/${encodeURIComponent(saved.id)}/exports/${encodeURIComponent(file.id)}">下载 ${e(file.format.toUpperCase())} · ${new Date(file.createdAt).toLocaleString("zh-CN")}</a>`).join("")}`,
	);
	const toc = menu(
		"chapters",
		"目录",
		doc.sections.map((s, i) => `<button data-write="jump" data-index="${i}">${e(s.title)}</button>`).join(""),
	);
	const types = Object.entries(labels)
		.map(
			([key, label]) =>
				`<option value="${key}" ${work.type === key ? "selected" : ""}>${label}${key === recommended ? " · 推荐" : ""}</option>`,
		)
		.join("");
	const snapshot = saved ? saved.caseSnapshot || {} : record;
	const content = doc.sections
		.map(
			(
				s,
				i,
			) => `<section id="chapter-${i}"><header><h3>${e(s.title)}</h3>${saved ? "" : `<button class="desk-tool" data-write="picture" data-index="${i}">添加图片</button>`}</header>${saved ? `<p>${e(s.text)}</p>` : `<textarea rows="1" data-text="${i}" maxlength="10000" aria-label="${e(s.title)}" placeholder="填写${e(s.title)}">${e(s.text)}</textarea>`}
 ${(s.images || []).map((image, j) => `<figure><img src="${mediaPath(record, image)}" alt="${e(image.caption)}">${saved ? `<figcaption>${e(image.caption)}</figcaption>` : `<input data-caption="${i}" data-image="${j}" maxlength="300" aria-label="图注" value="${e(image.caption)}"><button class="desk-tool" data-write="remove" data-index="${i}" data-image="${j}">移除图片</button>`}</figure>`).join("")}</section>`,
		)
		.join("");
	const paper = `<article class="writing-paper"><div class="writing-brand">满坤质量工程 <small>${e(snapshot.number)}</small></div>${saved ? `<h2>${e(doc.title)}</h2>` : `<input data-title aria-label="报告标题" maxlength="300" value="${e(doc.title)}">`}<div class="writing-meta">${[snapshot.customer, snapshot.part, snapshot.batch].filter(Boolean).map(e).join("　·　")}</div>${content}<details><summary>引用证据（${doc.sources.length}）</summary>${(saved ? doc.sources : record.evidence.filter((x) => x.status === "confirmed")).map((source) => `<label>${saved ? "" : `<input type="checkbox" data-cite="${e(source.id)}" ${doc.sources.some((x) => x.id === source.id) ? "checked" : ""}>`} ${e(source.title)}　${e(source.location)}</label>`).join("")}</details></article>`;
	return `<div class="case-panel writing"><div class="writing-tools">${saved ? `<button data-write="history" class="btn">返回草稿</button><span>已保存 · ${new Date(saved.createdAt).toLocaleDateString("zh-CN")}</span>` : `<select aria-label="报告类型" data-type>${types}</select>`}${toc}${history}<div class="desk-actions">${saved ? "" : `<button data-write="ai" class="btn">AI 起草</button><button data-write="save" class="btn btn-primary">保存版本</button>`}${menu("write-export", "导出", `<button data-write="pdf">${saved ? "" : "保存并导出 "}PDF</button><button data-write="pptx">${saved ? "" : "保存并导出 "}PPTX</button>`)}</div></div><div class="writing-scroll">${saved && !saved.reportType ? legacy(record, saved, state) : paper}</div><dialog class="writing-dialog"></dialog></div>`;
}

// 只处理报告画布，历史版本只读，保存与导出均使用服务端返回的版本编号。
export function bindEditor(root, state, { api, notify, render, downloadReport, e }) {
	const panel = root.querySelector(".writing");
	if (!panel) return;
	const record = state.current,
		work = drafts.get(record.id),
		draft = work.byType[work.type];
	const saved = record.reports.find((r) => r.id === state.reportId);
	const dialog = panel.querySelector("dialog");
	const endpoint = `/api/cases/${encodeURIComponent(record.id)}`;
	const resize = (field) => {
		field.style.height = "auto";
		field.style.height = `${field.scrollHeight + 4}px`;
	};
	const layout = () => panel.querySelectorAll("textarea").forEach(resize);
	layout();
	window.addEventListener("resize", layout, { signal: state.editorAbort.signal });
	const redraw = () => {
		const y = panel.querySelector(".writing-scroll").scrollTop;
		render();
		root.querySelector(".writing-scroll").scrollTop = y;
	};
	// 只在新草稿中配入已确认的缺陷页图片，历史版本与人工删除的图片保持原样。
	if (!saved && !work.illustrated?.has(work.type)) {
		const source = record.evidence.find(
			(item) =>
				item.kind === "原始客诉报告" &&
				item.status === "confirmed" &&
				item.attachmentId &&
				/第\s*\d+[–—至-]\d+\s*页/.test(item.location),
		);
		if (source) {
			const page = Number(source.location.match(/[–—至-](\d+)\s*页/)[1]);
			const type = work.type;
			const section = draft.sections[type === "8d" ? 1 : 0];
			const image = { attachmentId: source.attachmentId, page, caption: `${record.title} · 原报告第 ${page} 页` };
			api(`${endpoint}/attachments/${encodeURIComponent(source.attachmentId)}/page-media?page=${page}`)
				.then(({ images }) => {
					if (
						!panel.isConnected ||
						work.busy ||
						!images?.length ||
						section.images?.length ||
						work.illustrated?.has(type)
					)
						return;
					work.illustrated ??= new Set();
					work.illustrated.add(type);
					// 页面内多图时按原始像素面积选择，排除小图标，保留原件页码供核对。
					return Promise.all(
						images.slice(0, 6).map(async (name) => {
							const picture = new Image();
							picture.src = mediaPath(record, { ...image, name });
							try {
								await picture.decode();
								return { name, area: picture.naturalWidth * picture.naturalHeight };
							} catch {
								return { name, area: 0 };
							}
						}),
					).then((items) => {
						const best = items.sort((a, b) => b.area - a.area)[0];
						if (
							!panel.isConnected ||
							work.busy ||
							work.dirty ||
							section.images?.length ||
							best.area < 50000 ||
							dialog.open ||
							panel.contains(document.activeElement)
						)
							return;
						section.images = [{ ...image, name: best.name }];
						redraw();
					});
				})
				.catch(() => {
					/* 原件不可用时保留文字草稿，可从章节手动补图。 */
				});
		}
	}
	panel.oninput = ({ target: t }) => {
		if (t.matches("[data-title]")) draft.title = t.value;
		else if (t.matches("[data-text]")) {
			draft.sections[t.dataset.text].text = t.value;
			resize(t);
		} else if (t.matches("[data-caption]"))
			draft.sections[t.dataset.caption].images[t.dataset.image].caption = t.value;
		else if (t.matches("[data-cite]")) {
			const ids = new Set([...panel.querySelectorAll("[data-cite]:checked")].map((el) => el.dataset.cite));
			draft.sources = record.evidence
				.filter((x) => ids.has(x.id))
				.map(({ id, title, source, location }) => ({ id, title, source, location }));
			panel.querySelector(".writing-paper summary").textContent = `引用证据（${ids.size}）`;
		} else return;
		work.dirty = true;
	};
	panel.onchange = ({ target: t }) => {
		if (t.matches("[data-type]")) {
			work.type = t.value;
			render();
		}
	};
	function review(title, body, label, apply) {
		dialog.innerHTML = `<h2>${title}</h2>${body}<footer><button class="btn" data-cancel>取消</button><button class="btn btn-primary" data-apply>${label}</button></footer>`;
		dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
		dialog.querySelector("[data-apply]").onclick = () => {
			dialog.close();
			apply();
		};
		dialog.showModal();
	}
	async function perform(action, button) {
		if (!panel.isConnected || work.busy) return;
		work.busy = true;
		panel.inert = true;
		const label = button.textContent;
		button.textContent = action === "ai" ? "起草中…" : "处理中…";
		try {
			if (action === "ai") {
				const { paragraphs } = await api(`${endpoint}/report-draft`, {
					method: "POST",
					body: JSON.stringify({
						reportType: work.type,
						sections: draft.sections.map(({ title, text }) => ({ title, text })),
					}),
				});
				if (!panel.isConnected) return;
				review(
					"核对 AI 草稿",
					paragraphs.map((t, i) => `<h3>${e(draft.sections[i].title)}</h3><p>${e(t)}</p>`).join(""),
					"采用正文",
					() => {
						paragraphs.forEach((t, i) => {
							draft.sections[i].text = t;
						});
						work.dirty = true;
						render();
					},
				);
				return;
			}
			let version = saved;
			if (!version) {
				const updated = await api(`${endpoint}/reports`, {
					method: "POST",
					body: JSON.stringify({
						...draft,
						internalNotes: draftWarnings(record, draft),
						updatedAt: record.updatedAt,
					}),
				});
				version = updated.reports.at(-1);
				work.updatedAt = updated.updatedAt;
				if (!panel.isConnected) return;
				state.current = updated;
				state.reportId = version.id;
				render();
				notify("已保存新版本");
			}
			if (action !== "save") await downloadReport(version.id, action, record.id);
		} catch (error) {
			notify(error.message || "操作失败，请重试", true);
		} finally {
			panel.inert = false;
			work.busy = false;
			button.textContent = label;
		}
	}
	panel.onclick = async (event) => {
		const button = event.target.closest("[data-write]");
		if (!button) return;
		button.closest("[popover]")?.hidePopover();
		const { write: action, index, id, image } = button.dataset;
		if (action === "history") {
			state.reportId = id || null;
			return render();
		}
		if (action === "jump") {
			panel
				.querySelector(saved && !saved.reportType ? `#report-sec-d${Number(index) + 1}` : `#chapter-${index}`)
				?.scrollIntoView({ block: "start" });
			return;
		}
		if (action === "remove") {
			draft.sections[index].images.splice(Number(image), 1);
			work.dirty = true;
			return redraw();
		}
		if (action === "picture") {
			const pages = new Map();
			for (const item of record.evidence) {
				const range = item.location?.match(/第\s*(\d+)(?:\s*[-–—至]\s*(\d+))?/);
				if (!range || item.status !== "confirmed" || !item.attachmentId) continue;
				for (
					let page = Number(range[1]);
					page <= Math.min(Number(range[2] || range[1]), Number(range[1]) + 30);
					page++
				)
					pages.set(`${item.attachmentId}:${page}`, {
						attachmentId: item.attachmentId,
						page,
						caption: `${item.title} · 第 ${page} 页`,
					});
			}
			if (!pages.size) return notify("请先在资料与证据中确认带页码的报告");
			dialog.innerHTML = `<h2>从原报告选图</h2><select aria-label="原报告页">${[...pages].map(([key, p]) => `<option value="${e(key)}">${e(p.caption)}</option>`).join("")}</select><div class="writing-images"></div><button class="btn">关闭</button>`;
			dialog.querySelector("button").onclick = () => dialog.close();
			dialog.showModal();
			const picker = dialog.querySelector("select"),
				grid = dialog.querySelector(".writing-images");
			picker.onchange = async () => {
				const page = pages.get(picker.value);
				grid.textContent = "正在读取图片…";
				try {
					const { images } = await api(
						`${endpoint}/attachments/${encodeURIComponent(page.attachmentId)}/page-media?page=${page.page}`,
					);
					if (page !== pages.get(picker.value)) return;
					grid.innerHTML =
						images
							.map(
								(name, i) =>
									`<button aria-label="插入图片 ${i + 1}"><img src="${mediaPath(record, { ...page, name })}" alt="${e(page.caption)}"></button>`,
							)
							.join("") || "本页没有图片，请选择其他页";
					grid.querySelectorAll("button").forEach((btn, i) => {
						btn.onclick = () => {
							draft.sections[index].images ??= [];
							draft.sections[index].images.push({ ...page, name: images[i] });
							work.dirty = true;
							dialog.close();
							redraw();
						};
					});
				} catch {
					grid.textContent = "读取失败，请重新选择来源页";
				}
			};
			return picker.onchange();
		}
		if (!saved && !draft.title.trim()) return notify("请填写报告标题", true);
		const warnings = saved ? saved.internalNotes || [] : draftWarnings(record, draft);
		if (action !== "save" && warnings.length)
			return review(
				action === "ai" ? "起草前核对" : "导出前核对",
				warnings.map((w) => `<p>${e(w)}</p>`).join(""),
				action === "ai" ? "继续起草" : "继续导出",
				() => perform(action, button),
			);
		await perform(action, button);
	};
}
