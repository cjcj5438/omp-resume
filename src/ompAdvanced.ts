/**
 * 命令速查的「高阶用法」数据：一个场景 → 按顺序敲的一组命令（进阶版组合）。
 *
 * 与 `ompCombos.ts` 的区别：组合用法是日常场景的稳妥开局，这里是需要一点
 * 经验的高阶玩法（自主目标、并行派活、模型交接等）。每一步只引用
 * `OMP_COMMANDS` 中真实存在的命令（含别名），单测逐条校验；带参数的步骤
 * 写成含 `<占位符>` 的模板，由用户自行替换。
 * 场景与注意均以命令注册表和命令详解为准（基准见 ompCommands.ts），
 * 不描述表外的行为。
 */
import { findOmpCommand } from "./ompCommands";

export interface OmpAdvancedStep {
  /** 要复制的命令行（含前导 `/`），可带 `<占位符>`。 */
  cmd: string;
  /** 一句话说明这一步做什么。 */
  note: string;
}

export interface OmpAdvanced {
  id: string;
  /** 场景标题。 */
  title: string;
  /** 难度标签（中文）。 */
  level: string;
  /** 什么场景下用这套打法（中文）。 */
  when: string;
  steps: OmpAdvancedStep[];
  /** 一句中文建议：省钱、防跑飞、先计划再执行等，只写有依据的提醒。 */
  tip?: string;
}

export const OMP_ADVANCED: OmpAdvanced[] = [
  {
    id: "goal-budget",
    title: "给长任务设目标和预算",
    level: "高阶",
    when: "目标明确但路径很长，想让 omp 自己一轮轮推进、又怕它跑飞烧额度时。",
    steps: [
      { cmd: "/goal set <目标描述>", note: "先把目标定下来，进入目标模式自主推进。" },
      { cmd: "/goal budget <N|off>", note: "给这轮设一个 token 预算，超了就停，不会无限跑下去。" },
      { cmd: "/goal show", note: "随时查看目标详情与当前进度，确认方向没歪。" },
      { cmd: "/usage", note: "顺手看一眼各服务商的额度还剩多少。" },
    ],
    tip: "先设预算再放手：把 N 换成你能接受的 token 数，写 off 才是关闭预算。",
  },
  {
    id: "vibe-parallel",
    title: "并行派活：主会话只当指挥",
    level: "高阶",
    when: "任务能拆成几条互不依赖的支线，想同时推进、主会话只负责派活和验收时。",
    steps: [
      { cmd: "/plan <任务拆分>", note: "先计划再执行：把总目标拆成几条清楚、无重叠的支线。" },
      { cmd: "/vibe <总目标>", note: "进入 vibe 模式，主会话只做只读指挥，活派给常驻工作会话并行干。" },
      { cmd: "/hub", note: "打开实时 agent 总览，随时看各路跑到哪了。" },
      { cmd: "/jobs full", note: "查看后台任务的完整命令行，卡住的先定位再处理。" },
      { cmd: "/pause", note: "发现集体跑偏时一键冻结全部 agent，先停住再纠偏。" },
    ],
    tip: "vibe 会拉起常驻工作会话并行干活，同样消耗额度与并发槽位，支线别拆太多。",
  },
  {
    id: "prewalk-handover",
    title: "规划用贵模型，动手切便宜模型",
    level: "高阶",
    when: "方案值得用强模型想清楚、具体执行又重复费钱，想让执行阶段自动交接给便宜模型时。",
    steps: [
      { cmd: "/plan <任务目标>", note: "先进入计划模式，用当前（贵）模型把方案想透。" },
      { cmd: "/prewalk <provider/model>", note: "预约一次性交接：到第一次改代码时自动切到指定执行模型继续。" },
      { cmd: "/effort <档位>", note: "按任务难度再确认执行档位（可按需改档位）。" },
    ],
    tip: "先计划再执行、再交接：贵模型只管想明白，重复活交给便宜模型，能省下不少额度。",
  },
  {
    id: "modelpreset-switch",
    title: "存几套模型打法，一键切换",
    level: "高阶",
    when: "经常在「认真档」和「省钱档」之间来回切，每次手动换模型加档位很麻烦时。",
    steps: [
      { cmd: "/modelpreset save <预设名>", note: "把当前的角色模型加推理档位组合存成一个预设。" },
      { cmd: "/switch @slow:high", note: "临时想压强度时，也可以一行切到指定角色与档位（如 @slow:high）。" },
      { cmd: "/modelpreset switch <预设名>", note: "之后一键切回存好的整套组合，不用逐项重设。" },
      { cmd: "/usage", note: "切换前先看额度，省钱档和认真档的账目分开看更清楚。" },
    ],
    tip: "简单批量活切到省钱档（slow 方向），关键改动再切回认真档，钱花在刀刃上。",
  },
  {
    id: "advisor-review",
    title: "关键改动请评审官盯一遍",
    level: "高阶",
    when: "对模型输出不太放心，尤其是关键改动前，想让每轮都有个复核意见时。",
    steps: [
      { cmd: "/advisor on", note: "打开评审官，之后每轮给出复核意见。" },
      { cmd: "/advisor status", note: "确认评审官当前是开着的，别以为开成功了其实没开。" },
      { cmd: "/cleanse", note: "关键改动落地前先并行检测并修复项目诊断问题。" },
      { cmd: "/advisor off", note: "收尾后关掉评审官，避免后续每轮都多花一轮复核。" },
    ],
    tip: "评审官是质量保险不是常驻开关：关键改动前打开，没看懂它的意见就别急着提交。",
  },
  {
    id: "memory-health",
    title: "记忆库体检：记住了什么、有没有坏",
    level: "高阶",
    when: "怀疑 omp 记不住或记错了长期信息，想看清记了什么、统计是否正常时。",
    steps: [
      { cmd: "/memory view", note: "先看当前注入的长期记忆，到底记了哪些内容。" },
      { cmd: "/memory stats", note: "看记忆库统计：各 bank 的条目、triple 数与最后写入时间。" },
      { cmd: "/memory diagnose", note: "跑一遍后端诊断，有问题会直接列出来。" },
      { cmd: "/memory enqueue", note: "需要时强制合并一次，让当前会话内容沉淀进记忆库。" },
    ],
    tip: "别随便用 /memory clear：mnemopi 后端下它会删除整个记忆库且不可撤销，体检先从看开始。",
  },
  {
    id: "mcp-connect",
    title: "接外部工具：先接通再开工",
    level: "高阶",
    when: "想让 agent 用上外部工具（搜索、数据库、浏览器等），先把 MCP 服务接进来并测通时。",
    steps: [
      { cmd: "/mcp add <服务名>", note: "新增 MCP 服务：只给名称会进交互向导，也可以照参数模板补齐。" },
      { cmd: "/mcp test <服务名>", note: "接入后先测一次，确认真的连得通、不是假上线。" },
      { cmd: "/mcp list", note: "列出已配置服务并确认处于启用状态，再正式开工。" },
    ],
    tip: "外部服务只接可信来源；/mcp remove 会删掉配置要重新配，别拿生产服务练手。",
  },
  {
    id: "collab-share-live",
    title: "拉人实时一起看，结束及时收摊",
    level: "高阶",
    when: "需要别人实时看你操作、一起排查问题（比如结对看线上故障），或临时把会话开给同事看时。",
    steps: [
      { cmd: "/collab start", note: "开始共享当前会话，对方可以实时看到你的操作过程。" },
      { cmd: "/collab status", note: "确认共享还在不在、当前什么状态。" },
      { cmd: "/collab stop", note: "协作结束立刻停止共享，别让会话一直对外开着。" },
    ],
    tip: "共享期间对方能实时看到会话内容（含终端输出），敏感信息先清场，结束记得 stop。",
  },
];

/**
 * 高阶用法过滤：标题、何时使用、难度、建议、每步命令与说明，
 * 大小写不敏感子串匹配；空查询返回原数组。
 */
export function filterOmpAdvanced(list: OmpAdvanced[], query: string): OmpAdvanced[] {
  const q = query.trim().toLowerCase().replace(/^\/+/, "");
  if (!q) return list;
  return list.filter((c) => {
    if ((c.title ?? "").toLowerCase().includes(q)) return true;
    if ((c.level ?? "").toLowerCase().includes(q)) return true;
    if ((c.when ?? "").toLowerCase().includes(q)) return true;
    if (c.tip !== undefined && c.tip.toLowerCase().includes(q)) return true;
    return (c.steps ?? []).some(
      (s) => (s.cmd ?? "").toLowerCase().includes(q) || (s.note ?? "").toLowerCase().includes(q),
    );
  });
}

/** 高阶用法里某一步不存在于内置注册表时返回该步，便于单测与调试。 */
export function findUnknownAdvancedStep(item: OmpAdvanced): OmpAdvancedStep | undefined {
  return item.steps.find((s) => {
    const name = s.cmd.trim().replace(/^\/+/, "").split(/\s+/, 1)[0] ?? "";
    return findOmpCommand(name) === undefined;
  });
}
