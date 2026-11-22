import { join } from "node:path";
import type { ComplaintCase } from "./types.ts";

type SeedCase = Pick<
	ComplaintCase,
	| "number"
	| "title"
	| "customer"
	| "part"
	| "customerPart"
	| "batch"
	| "productionDate"
	| "productionDateStatus"
	| "description"
	| "spec"
	| "measured"
	| "quantity"
	| "quantityTotal"
	| "defectRate"
	| "owner"
	| "severity"
	| "stage"
	| "evidence"
	| "hypotheses"
	| "actions"
	| "reports"
	| "stageNotes"
	| "closure"
> & {
	seedId: string;
	attachmentName: string;
	// 种子内容修订号用于给已初始化案件补齐新增资料，不覆盖新版本之后的人工修改。
	seedRevision: number;
};

// 种子内容只转录原报告可追溯的字段，存在冲突的字段保留待核对状态。
// 修订号按案件独立记录：光祥案件为 6（补入 PPTX 文本解析与录入队列），萨基姆案件为 3。
export const initialCases: SeedCase[] = [
	{
		seedId: "10000000-0000-4000-8000-000000000001",
		seedRevision: 3,
		number: "CS20260702001",
		title: "槽孔尺寸超差",
		customer: "萨基姆",
		part: "C390CC0463705C0",
		customerPart: "254172776",
		batch: "2611",
		productionDate: "",
		productionDateStatus: "needs-review",
		description:
			"客户反馈料号 254172776（MK P/N C390CC0463705C0）槽孔尺寸超差。要求 1.40 ± 0.05 mm（1.35–1.45 mm），实测 1.14 mm，客户端发现 24 pcs。",
		spec: "1.40 ± 0.05 mm",
		measured: "1.14 mm",
		quantity: 24,
		owner: "彭磊",
		severity: "critical",
		stage: "D6",
		evidence: [
			{
				id: "ev-seed-sagem-fields",
				title: "客户、料号与尺寸要求",
				kind: "原始客诉报告",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 3–4 页",
				date: "",
				excerpt:
					"报告 D1/D2：缺陷发现地点突尼斯；客户投诉时间 2026.7.2；客户萨基姆；MK 料号 C390CC0463705C0；客户料号 254172776；批号 2611；缺陷 24 pcs；等级 Critical；报告编号 CS20260702001。槽孔要求 1.40 ± 0.05 mm（1.35–1.45 mm），实测 1.14 mm。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-team",
				title: "问题解决团队与职责",
				kind: "报告 D1",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 3 页",
				date: "",
				excerpt:
					"报告 D1：组长彭磊（品质经理，统筹客诉内外部进度）；成员白丽晶（客服经理，负责内部分析、改善跟进和效果确认）、罗小华（品质 PQA，负责出货前质量监控与改善追踪）、郭检香（客服，负责客诉跟进与报告整理）、熊守良（工艺主管，负责失效分析与措施制定）、叶果（成型主管，负责生产记录与措施执行）。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-containment",
				title: "库存与在制品围堵",
				kind: "围堵记录",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 5 页",
				date: "",
				excerpt:
					"报告 D3：客户端光板库存 84K 申请正常使用、不良报废；客户端成品无；在途 95,580 pcs 无风险、申请正常使用；满坤仓库 800 pcs 退仓返检未发现不良；在制品无。各项措施责任人分别为郭检香、叶果，计划与完成日期均为 7/4，状态 close。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-routing",
				title: "工序定位与锣带结构",
				kind: "根因分析",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 6–8 页",
				date: "",
				excerpt:
					"报告 D4：图纸确认异常槽孔为成型锣出，产生站为成型；风险工序排查覆盖电镀、电测、AVI、沉银、IMS、AOI、线路、防焊、文字后烤、成型、FQC2 和包装入库；槽孔先由粗锣刀锣至 1.0 mm，再由精修刀精修至 1.4 mm，异常发生在精修过程。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-alarm",
				title: "精修刀两次断刀记录",
				kind: "设备记录",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 9–10 页",
				date: "",
				excerpt:
					"报告 D4：锣带包含精修流程，可排除漏精修；M36 锣机后台日志记录 3/21 15:22 和 3/29 09:36 两次精修刀断刀，与生产报表记录相符。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-set",
				title: "断刀 set 错位与风险数量",
				kind: "根因分析",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 11 页",
				date: "",
				excerpt:
					"报告 D4：断刀位置对应 2#set（锣槽顺序 1–4，4 pcs/set），2# 断刀后 3#、4# 漏锣；实际送检记录均为 4#set，补锣从 4#set 开始，导致 3#、4# 继续漏锣。按 4 pcs/set × 3 叠 × 2 set × 2 次断刀计算，风险数量 48 pcs。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-hose",
				title: "吸尘管破损与碎料残留",
				kind: "根因分析",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 12 页",
				date: "",
				excerpt:
					"报告 D4：主轴吸尘管破损，粗锣后内槽孔和内形区域残留板粉粉尘及碎料，精修刀碰到碎料导致断刀，确认为吸尘不足。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-escape",
				title: "断刀处理流程只要求送检异常 set",
				kind: "流程记录",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 13 页",
				date: "",
				excerpt:
					"报告 D4：成型作业规范要求发现精修刀断刀后找出断刀并将断刀 set 全部送检，但未要求整 PNL 送检；人员送错板时会导致漏送检。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-root",
				title: "发生原因、流出原因与 5Why",
				kind: "根因报告",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 14–15 页",
				date: "",
				excerpt:
					"报告 D4 结论：发生原因为吸尘管破损导致吸尘不足、精修刀断刀和漏精修；流出原因为断刀后只要求送检异常 set、未送整 PNL，人员送错板，且 ERP 无防呆通知。发生 5Why 追至吸尘管老化破损；流出 5Why 追至文件只要求送检断刀 set。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-actions",
				title: "D5 五项改善措施",
				kind: "改善记录",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 16–20 页",
				date: "",
				excerpt:
					"报告 D5：更换吸尘管并新增每日点检；断刀后整 PNL 送检并建立漏锣品质红线；建立 ERP 断刀自动锁账；全员断刀处理教育训练；PQA 每日稽查断刀报警与处理。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-erp",
				title: "ERP 防呆方案与目标日期",
				kind: "改善记录",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 18 页",
				date: "",
				excerpt:
					"报告 D5：人员上机前扫工单带入料号和批号；生产中如遇断刀，系统自动锁定该批次，需品质确认处置后解锁过账。目标实施日期为 7 月 7 日。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-sagem-closure",
				title: "效果验证与预防再发状态",
				kind: "闭环状态",
				source: "b55146301a69461416de0c1ae35cd8a3.pptx",
				location: "第 21–22 页",
				date: "",
				excerpt:
					"报告 D6 记录改善对策已完成，客户端效果仍待跟进。D7 记录大族锣机作业指导书 MK3-WI-PROD(BR)-06 于 2026.7.4 修订完成，培训签到表于 2026.7.4 归档；产品开发规范、测试规范、FMEA 和 CP 未修订。",
				strength: "A",
				status: "confirmed",
			},
		],
		hypotheses: [
			{
				id: "hyp-seed-sagem-occurrence",
				title: "主轴吸尘管破损导致断刀和漏精修",
				category: "occurrence",
				rationale:
					"原始 8D 报告将发生原因追至吸尘管破损、吸尘不足、精修刀断刀和漏精修，并记录两次断刀和风险 48 pcs。",
				check: "核对 M36 后台两次断刀日志、2#set 断刀位置、3#/4# 漏锣以及补锣从 4#set 开始的路径。",
				status: "confirmed",
				supportIds: [
					"ev-seed-sagem-routing",
					"ev-seed-sagem-alarm",
					"ev-seed-sagem-set",
					"ev-seed-sagem-hose",
					"ev-seed-sagem-root",
				],
				counterIds: [],
				confirmationSource: "原始 8D 报告",
			},
			{
				id: "hyp-seed-sagem-escape",
				title: "只送检断刀 set 且送错板，ERP 无防呆",
				category: "escape",
				rationale: "原始 8D 报告记录的流出原因：断刀处理流程未要求整 PNL 送检，人员送错板且 ERP 不能自动通知品质。",
				check: "核对送检记录为 4#set、补锣从 4#set 开始，以及作业规范只要求送检断刀 set。",
				status: "confirmed",
				supportIds: ["ev-seed-sagem-set", "ev-seed-sagem-escape", "ev-seed-sagem-erp", "ev-seed-sagem-root"],
				counterIds: [],
				confirmationSource: "原始 8D 报告",
			},
		],
		actions: [
			{
				id: "act-seed-sagem-hose",
				title: "更换破损吸尘管并新增每日点检",
				owner: "",
				due: "2026-07-04",
				status: "done",
				acceptance: "D5 记录已更换吸尘管并更新点检表；D6 记录改善对策已完成。",
				sourceEvidenceId: "ev-seed-sagem-actions",
			},
			{
				id: "act-seed-sagem-panel",
				title: "断刀后整 PNL 送检并建立漏锣品质红线",
				owner: "",
				due: "2026-07-04",
				status: "done",
				acceptance: "D5 记录已修订断刀处理流程并建立品质红线；D7 记录 SOP 修订完成。",
				sourceEvidenceId: "ev-seed-sagem-actions",
			},
			{
				id: "act-seed-sagem-erp",
				title: "ERP 断刀自动锁账，品质确认后解锁过账",
				owner: "",
				due: "2026-07-07",
				status: "verify",
				acceptance: "报告目标 2026-07-07 实施，未提供上线确认记录。",
				sourceEvidenceId: "ev-seed-sagem-erp",
			},
			{
				id: "act-seed-sagem-training",
				title: "全员断刀处理教育训练",
				owner: "叶果",
				due: "2026-07-04",
				status: "done",
				acceptance: "D7 记录培训签到表于 2026.7.4 归档。",
				sourceEvidenceId: "ev-seed-sagem-actions",
			},
			{
				id: "act-seed-sagem-pqa",
				title: "PQA 每日稽查断刀报警与处理",
				owner: "",
				due: "",
				status: "doing",
				acceptance: "报告列为每日稽查，未提供稽查结果。",
				sourceEvidenceId: "ev-seed-sagem-actions",
			},
			{
				id: "act-seed-sagem-sop",
				title: "修订大族锣机作业指导书 MK3-WI-PROD(BR)-06",
				owner: "熊守良",
				due: "2026-07-04",
				status: "done",
				acceptance: "D7 记录 2026.7.4 完成。",
				sourceEvidenceId: "ev-seed-sagem-closure",
			},
		],
		reports: [],
		stageNotes: {
			team: "组长：彭磊（品质经理）；成员：白丽晶（客服经理）、罗小华（品质 PQA）、郭检香（客服）、熊守良（工艺主管）、叶果（成型主管）。",
			d1: "缺陷发现地点：突尼斯；客户投诉时间 2026.7.2；客户：萨基姆；MK 料号 C390CC0463705C0；客户料号 254172776；批号 2611；缺陷 24 pcs；等级 Critical；报告编号 CS20260702001。",
			d2: "要求 1.40 ± 0.05 mm（1.35–1.45 mm），实测 1.14 mm；异常位置见报告第 4 页。",
			containment:
				"客户端光板库存 84K 特采并报废不良，在途 95,580 pcs 特采，满坤仓库 800 pcs 退仓返检未发现不良，在制品无；各项完成日期 7/4。",
			riskScope:
				"客户端成品无；厂内按 4 pcs/set × 3 叠 × 2 set × 2 次断刀计算风险 48 pcs，报告未记录该 48 pcs 的单独处置结果。",
			d4: "图纸确认异常槽孔由成型锣出；锣带为粗锣 1.0 mm 后精修至 1.4 mm，含精修流程；M36 于 3/21 15:22 和 3/29 09:36 两次断刀，与生产记录相符。",
			occurrenceCause: "报告结论：吸尘管破损导致吸尘不足，精修刀碰到碎料断刀，断刀后导致漏精修。",
			escapeCause: "报告结论：断刀后只要求送检异常 set、未送整 PNL，人员送错板，且 ERP 无防呆通知品质。",
			fiveWhyOccurrence: "槽孔尺寸小 → 漏精修 → 生产中断刀 → 锣刀打到废料 → 吸尘不足 → 吸尘管老化破损。",
			fiveWhyEscape: "不良流出 → 不良板送错漏检 → 只送检断刀 set、未送整 PNL → 文件只要求送检断刀 set。",
			d5: "更换吸尘管并每日点检；断刀后整 PNL 送检并设漏锣品质红线；ERP 断刀自动锁账；全员再培训；PQA 每日稽查。报告 D5 未逐项记录责任人。",
			d6: "报告记录改善对策已完成，客户端效果待跟进，未提供客户端验证数据。",
			d7: "大族锣机作业指导书 MK3-WI-PROD(BR)-06 于 2026.7.4 修订；培训签到表于 2026.7.4 归档；产品开发规范、测试规范、FMEA、CP 未修订。",
			productionDate: "原报告 D1 未提供生产日期。资料分析方案提到 2126，待人工核对。",
		},
		closure: {
			status: "open",
			validation: false,
			prevention: true,
			reportIssued: true,
			note: "措施完成，客户端效果待跟进。",
		},
		attachmentName: "b55146301a69461416de0c1ae35cd8a3.pptx",
	},
	{
		seedId: "10000000-0000-4000-8000-000000000002",
		seedRevision: 6,
		number: "CS2026072701",
		title: "油墨擦花",
		customer: "光祥",
		part: "C736EE0466177A",
		customerPart: "P0156-AFXX-4C54-V0.1E(2.0)",
		batch: "2126",
		productionDate: "",
		description:
			"2026/8/2 光祥产线反馈 SMT 6 线生产 SO2605081/-1 订单（AF-II 1.56 系列）对色时白屏呈波浪状黑白配；SMT 工程整改中发现 PCB 焊盘来料不规则、残缺并带异物。批量 236/288 pcs。",
		spec: "",
		measured: "",
		quantity: 236,
		quantityTotal: 288,
		defectRate: "80.9%",
		owner: "彭磊",
		severity: "critical",
		stage: "D6",
		evidence: [
			{
				id: "ev-seed-guangxiang-fields",
				title: "客户、机型与不良数量",
				kind: "原始客诉报告",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 3–4 页",
				date: "2026-08-02",
				process: "SMT 6 线 / 防焊丝印",
				excerpt:
					"报告 D1/D2：缺陷发现地点光祥产线；客户投诉时间 2026/8/2；客户光祥；MK 料号 C736EE0466177A；客户机型 P0156-AFXX-4C54-V0.1E(2.0)；生产日期栏 2126、批次号栏空白；不良 236/288=80.9%；等级 Critical；报告编号 CS2026072701。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-team",
				title: "问题解决团队与职责",
				kind: "报告 D1",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 3 页",
				date: "",
				excerpt:
					"报告 D1：组长彭磊（品质经理，统筹客诉内外部进度）；成员黎文峰（客服经理）、汪佳辉（品质主管）、刘常珏（客服主管）、谭钢强（工艺总监）、杨洁（工艺工程师）、左强（防焊主管）、罗金利（FQC 主管）、刘星星（FQA 主管）。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-containment",
				title: "客户端与厂内围堵结果",
				kind: "围堵记录",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 5 页",
				date: "",
				excerpt:
					"报告 D3：客户端深圳 PCBA 已提供保证函特采；客户端 PCB 288 pcs 已安排驻厂返检，挑出 13 pcs 不良；在途深圳 PCB 无记录；厂内 19 pcs 全检挑出 13 pcs 好板与客户端换板。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-defect",
				title: "焊盘边缘掉油与摩擦发白",
				kind: "缺陷记录",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 6–8 页",
				date: "",
				excerpt:
					"报告 D2/D4：焊盘边缘油墨脱落导致焊盘不规则，边缘油墨周围线路面可见摩擦发白痕迹，油墨碎屑脱落后残留在焊盘表面；异常产生在防焊丝印后、包装前所有工序；FQC 留样对比显示仅客诉料号存在明显擦白。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-fishbone",
				title: "鱼骨图排查方向",
				kind: "根因分析",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 9 页",
				date: "",
				excerpt:
					"报告 D4 鱼骨图列出人员检板未用珍珠棉、胶框未保护板角、丝印后预烤时间不足、油墨硬度不足、曝光能量低、搬运动作不规范、用错油墨和粘度不符等方向。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-ink",
				title: "油墨型号核对",
				kind: "根因分析",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 10 页",
				date: "",
				excerpt:
					"报告 D4：MI 要求使用容大 H-8100 8BKT11，防焊实际使用 8BKT11；客诉与非客诉料号流程一致，油墨型号无异常。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-viscosity",
				title: "面油粘度核对",
				kind: "根因分析",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 11 页",
				date: "",
				excerpt: "报告 D4：面油粘度要求 120 ± 30 dPa·S，开油记录实测 130 dPa·S，符合要求。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-prebake",
				title: "防焊预烤温度核对",
				kind: "根因分析",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 12 页",
				date: "",
				excerpt: "报告 D4：防焊预烤要求 75℃ ± 2℃，预烤炉点检记录实测 75℃，符合要求。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-exposure-grid",
				title: "曝光尺格数符合厂内要求",
				kind: "根因分析",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 13 页",
				date: "",
				excerpt:
					"报告 D4：IC 面曝光尺 10 格、灯珠面 8 格；因灯珠面 PAD 多，能量过大会曝光不良；厂内哑黑油墨要求曝光能量 8–10 格，格数符合要求。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-root",
				title: "客诉料号曝光能量偏低",
				kind: "根因分析",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 14 页",
				date: "",
				excerpt:
					"报告 D4：同为曝光尺 8 格，客诉料号参考能量仅 310 mJ，其余非客诉料号至少 350 mJ；报告据此判断曝光能量偏低导致油墨固化不完全、偏脆，摩擦后擦花掉屑。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-escape",
				title: "焊盘边缘缺陷目视检出不足",
				kind: "流出原因报告",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 15–16 页",
				date: "",
				excerpt:
					"报告 D4：同类 LED 灯板均存在类似擦花和局部轻微掉油，其余客户未反馈贴件异常；焊盘边缘轻微掉油在目视下难以发现，检验员认为无异常放行。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-action",
				title: "曝光调整与 100% AVI",
				kind: "改善记录",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 17–19 页",
				date: "",
				excerpt:
					"报告 D5/D6：光祥料号灯面曝光下限由 8 格提高到 9 格（满 10 格残），在线料号跟进无异常；导入 100% AVI 检验防止目视漏失；改善周期自 2926 周开始，品质刘星星计划 2026/8/30 完成持续跟进汇总，当前状态持续跟进中。",
				strength: "A",
				status: "confirmed",
			},
			{
				id: "ev-seed-guangxiang-prevention",
				title: "D7 预防再发文件未修订",
				kind: "闭环状态",
				source: "c02a14cc609e63555ac32cd73f3714fc.pptx",
				location: "第 20 页",
				date: "",
				excerpt: "报告 D7：产品开发规范、FMEA、测试规范、CP、SOP 均未修订，表格各栏以“/”记录。",
				strength: "A",
				status: "confirmed",
			},
		],
		hypotheses: [
			{
				id: "hyp-seed-guangxiang-occurrence",
				title: "曝光能量偏低导致油墨固化不足",
				category: "occurrence",
				rationale:
					"报告排除油墨型号、粘度、预烤温度和曝光格数异常后，发现客诉料号 310 mJ 明显低于非客诉料号 ≥350 mJ，据此将曝光能量偏低列为发生原因。",
				check: "核对曝光生产记录和 mJ 实测；曝光尺格数相同不代表实际能量相同。",
				status: "confirmed",
				supportIds: [
					"ev-seed-guangxiang-defect",
					"ev-seed-guangxiang-ink",
					"ev-seed-guangxiang-viscosity",
					"ev-seed-guangxiang-prebake",
					"ev-seed-guangxiang-exposure-grid",
					"ev-seed-guangxiang-root",
				],
				counterIds: [],
				confirmationSource: "原始 8D 报告",
			},
			{
				id: "hyp-seed-guangxiang-escape",
				title: "目视检验未检出焊盘边缘掉油",
				category: "escape",
				rationale: "原始 8D 报告记录为流出原因：同类板均有轻微擦花，目视难以发现，检验员按无异常放行。",
				check: "核对 FQC 检验方式以及焊盘边缘轻微掉油的目视检出能力。",
				status: "confirmed",
				supportIds: ["ev-seed-guangxiang-defect", "ev-seed-guangxiang-escape"],
				counterIds: [],
				confirmationSource: "原始 8D 报告",
			},
		],
		actions: [
			{
				id: "act-seed-guangxiang-energy",
				title: "灯面曝光下限由 8 格调整为 9 格",
				owner: "",
				due: "",
				status: "done",
				acceptance: "D5 记录在线料号跟进无异常；报告未提供 mJ 闭环值，效果仍持续跟进。",
				sourceEvidenceId: "ev-seed-guangxiang-action",
			},
			{
				id: "act-seed-guangxiang-avi",
				title: "光祥料号导入 100% AVI 检验",
				owner: "",
				due: "",
				status: "done",
				acceptance: "D5 记录已导入 AVI 检验；报告未提供 AVI 检出数据。",
				sourceEvidenceId: "ev-seed-guangxiang-action",
			},
			{
				id: "act-seed-guangxiang-followup",
				title: "持续跟进汇总改善效果",
				owner: "刘星星",
				due: "2026-08-30",
				status: "doing",
				acceptance: "D6 计划 2026/8/30 完成持续跟进汇总，完成日期为空。",
				sourceEvidenceId: "ev-seed-guangxiang-action",
			},
		],
		reports: [],
		stageNotes: {
			team: "组长：彭磊（品质经理）；成员：黎文峰（客服经理）、汪佳辉（品质主管）、刘常珏（客服主管）、谭钢强（工艺总监）、杨洁（工艺工程师）、左强（防焊主管）、罗金利（FQC 主管）、刘星星（FQA 主管）。",
			d1: "缺陷发现地点：光祥产线；客户投诉时间 2026/8/2；客户：光祥；MK 料号 C736EE0466177A；客户机型 P0156-AFXX-4C54-V0.1E(2.0)；不良 236/288=80.9%；等级 Critical；报告编号 CS2026072701。",
			d2: "SMT 6 线生产 SO2605081/-1 订单（AF-II 1.56 系列），对色时白屏左右上下视角呈波浪状黑白配；焊盘来料不规则、残缺并带异物。",
			containment:
				"客户端深圳 PCBA 已提供保证函特采；客户端 PCB 288 pcs 驻厂返检挑出 13 pcs 不良；在途无记录；厂内 19 pcs 全检挑出 13 pcs 好板换板。",
			riskScope: "客诉批量 236/288 pcs；客户端 PCB 已返检 288 pcs；厂内已全检 19 pcs；在途数量报告未记录。",
			d4: "异常产生在防焊丝印后至包装前；FQC 留样对比仅客诉料号擦白；油墨型号 8BKT11、面油粘度 130 dPa·S、预烤 75℃、曝光尺 8 格均符合厂内要求；客诉料号曝光能量 310 mJ，其余非客诉料号 ≥350 mJ。",
			occurrenceCause:
				"报告结论：客诉料号曝光能量 310 mJ，低于非客诉料号 ≥350 mJ，油墨固化不完全且偏脆，板面摩擦后掉油墨碎屑，造成焊盘边缘不规则。",
			escapeCause: "报告结论：目视检出能力不足，焊盘边缘轻微掉油难以发现，FQC 未覆盖该缺陷，检验员放行。",
			d5: "光祥料号灯面曝光下限由 8 格提高到 9 格（满 10 格残）；导入 100% AVI 检验。报告 D5 未逐项记录责任人。",
			d6: "报告记录措施已导入执行，改善周期自 2926 周开始，在线料号无异常；品质刘星星计划 2026/8/30 完成持续跟进汇总，当前持续跟进中。",
			d7: "产品开发规范、FMEA、测试规范、CP、SOP 均未修订（报告 D7 全部为 /）。",
			quantityRatio: "原报告记录 236/288；资料分析方案计算为 80.9%。",
			improvement: "报告记录曝光尺由 8 格调整为 9 格，未提供 mJ 闭环值。",
			cycle: "报告记录改善周期为 2926 周，含义待核对。",
			productionDate:
				"原报告 D1 将 2126 列在生产日期栏，批次号栏为空白；当前案件按设计基线将 2126 作为批次显示，待人工核对。",
		},
		closure: {
			status: "open",
			validation: false,
			prevention: false,
			reportIssued: true,
			note: "D6 持续跟进中；曝光能量仅以格数记录，未提供 mJ 闭环值；D7 文件未修订。",
		},
		attachmentName: "c02a14cc609e63555ac32cd73f3714fc.pptx",
	},
];

export function buildInitialCase(seed: SeedCase, attachmentId: string): ComplaintCase {
	const now = new Date().toISOString();
	const { attachmentName, seedId, seedRevision, ...record } = seed;
	return {
		...record,
		id: seedId,
		seedRevision,
		evidence: seed.evidence.map((item) => ({ ...item, attachmentId })),
		createdAt: now,
		updatedAt: now,
		activity: [
			{ text: "已补充原始报告 D1–D7 资料", at: now },
			{ text: "已保存原始报告原件", at: now },
			{ text: "已从原始客诉报告导入", at: now },
		],
		attachments: [
			{
				id: attachmentId,
				name: attachmentName,
				type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
				byteLength: 0,
				excerpt: "原始 PPTX 已保存。当前未配置 PPTX 文本解析，可打开原件核对。",
				location: `原始报告：${attachmentName}`,
				parseStatus: "unsupported",
				parseNote: "原件可访问，当前未配置 PPTX 文本解析。",
			},
		],
		knowledgeCandidates: [],
	};
}

export function seedAttachmentPath(sourceDir: string, name: string): string {
	return join(sourceDir, name);
}
