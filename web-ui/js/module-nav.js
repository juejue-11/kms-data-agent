// 工作区切换保留当前案件与返回地址。
(() => {
	const caseLink = document.querySelector('[data-pcb-module="cases"]');
	const chatLink = document.querySelector('[data-pcb-module="chat"]');
	const reviewLink = document.querySelector('[data-pcb-module="review"]');
	if (!caseLink || !chatLink || !reviewLink) return;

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
		const reviewsPath = /^\/reviews\/?$/.test(location.pathname);
		const params = new URLSearchParams(location.search);
		const caseId = params.get("caseId");
		const active = casesPath ? caseLink : reviewsPath ? reviewLink : chatLink;
		for (const link of [chatLink, reviewLink, caseLink]) {
			if (link === active) link.setAttribute("aria-current", "page");
			else link.removeAttribute("aria-current");
		}
		const view = casesPath ? params.get("view") || "overview" : params.get("caseView") || "overview";
		try {
			if (casesPath) {
				sessionStorage.setItem("pcb.lastCaseLocation", currentLocation());
				if (caseId) chatLink.href = buildChatLocation(caseId, view);
				const saved = sessionStorage.getItem("pcb.lastChatLocation");
				if (!caseId && saved && /^\/(?:\?|$)/.test(saved)) chatLink.href = saved;
			} else if (reviewsPath) {
				const chat = sessionStorage.getItem("pcb.lastChatLocation");
				const cases = sessionStorage.getItem("pcb.lastCaseLocation");
				if (chat && /^\/(?:\?|$)/.test(chat)) chatLink.href = chat;
				if (cases && /^\/cases(?:\?|$)/.test(cases)) caseLink.href = cases;
			} else {
				sessionStorage.setItem("pcb.lastChatLocation", currentLocation());
				if (caseId) caseLink.href = buildCaseLocation(caseId, view);
				const saved = sessionStorage.getItem("pcb.lastCaseLocation");
				if (saved && /^\/cases(?:\?|$)/.test(saved)) {
					const previous = new URL(saved, location.origin);
					const previousView = previous.searchParams.get("view") || "overview";
					if (!caseId || (previous.searchParams.get("caseId") === caseId && previousView === view)) {
						caseLink.href = saved;
					}
				}
			}
		} catch {
			// 会话存储不可用时使用页面的默认入口。
		}
	}

	window.PcbModuleNavigation = { syncLocation };
	syncLocation();
	window.addEventListener("pageshow", syncLocation);
	window.addEventListener("popstate", syncLocation);
})();
