// 顶栏在两个工作区之间切换时保留当前案件，避免聊天和案件页面变成两套断开的入口。
(() => {
	const caseLink = document.querySelector('[data-pcb-module="cases"]');
	const chatLink = document.querySelector('[data-pcb-module="chat"]');
	if (!caseLink || !chatLink) return;

	function isCasesPath(pathname = location.pathname) {
		return /^\/cases\/?$/.test(pathname);
	}

	function currentLocation() {
		return `${location.pathname}${location.search}`;
	}

	function buildCaseLocation(caseId, view) {
		const params = new URLSearchParams();
		if (caseId) params.set("caseId", caseId);
		if (view && view !== "overview") params.set("view", view);
		const query = params.toString();
		return `/cases${query ? `?${query}` : ""}`;
	}

	function buildChatLocation(caseId, view) {
		const params = new URLSearchParams();
		if (caseId) params.set("caseId", caseId);
		if (caseId && view && view !== "overview") params.set("caseView", view);
		const query = params.toString();
		return `/${query ? `?${query}` : ""}`;
	}

	function syncLocation() {
		const casesPath = isCasesPath();
		const params = new URLSearchParams(location.search);
		const caseId = params.get("caseId");
		const view = casesPath ? params.get("view") || "overview" : params.get("caseView") || "overview";
		try {
			if (casesPath) {
				sessionStorage.setItem("pcb.lastCaseLocation", currentLocation());
				if (caseId) chatLink.href = buildChatLocation(caseId, view);
				const saved = sessionStorage.getItem("pcb.lastChatLocation");
				if (!caseId && saved && /^\/(?:\?|$)/.test(saved)) chatLink.href = saved;
			} else {
				sessionStorage.setItem("pcb.lastChatLocation", currentLocation());
				if (caseId) caseLink.href = buildCaseLocation(caseId, view);
				const saved = sessionStorage.getItem("pcb.lastCaseLocation");
				if (!caseId && saved && /^\/cases(?:\?|$)/.test(saved)) caseLink.href = saved;
			}
			chatLink.toggleAttribute("aria-current", !casesPath);
			caseLink.toggleAttribute("aria-current", casesPath);
		} catch {
			// 浏览器关闭会话存储时，顶栏仍能打开案件列表。
			chatLink.toggleAttribute("aria-current", !casesPath);
			caseLink.toggleAttribute("aria-current", casesPath);
		}
	}

	window.PcbModuleNavigation = { syncLocation };
	syncLocation();
	window.addEventListener("pageshow", syncLocation);
	window.addEventListener("popstate", syncLocation);
})();
