/**
 * 速查表远程数据组装：内置数据兜底 + 远程 payload 的宽松二次校验（与 Rust 同规则，
 * 任一条失败整体丢弃回退）。纯函数，不发网络请求；拉取走后端
 * `getCheatsheetRemote`（CONTRACT §27 / §4.82）。
 *
 * payload 在边界已由 Rust 解析校验（`CheatSheetPayload`，见 CONTRACT §27），
 * 这里只做防御式松校验：字段一律用 typeof/Array.isArray 现场收窄，不假设运行时形状。
 */
import { DEFAULT_CHEATSHEET_DATA, type CheatSheetData } from "./components/CheatSheetView";
import type { OmpCommandDetail } from "./ompCommandDetails";
import type { CheatSheetPayload, CheatSheetRemoteResult } from "./types";

export type { CheatSheetPayload };

function norm(s: string): string {
  return s.trim().replace(/^\/+/, "").toLowerCase();
}

function isStrArr(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/** 步骤首 token 能否在 slash 中通过 find 语义（名/别名）找到。 */
function stepCmdOk(cmd: unknown, findSet: ReadonlySet<string>): boolean {
  if (typeof cmd !== "string" || cmd.trim() === "") return false;
  const head = cmd.trim().split(/\s+/)[0] ?? "";
  return findSet.has(norm(head));
}

function isNonEmptyStr(v: unknown): boolean {
  return typeof v === "string" && v.trim() !== "";
}

/** 条目必填字段与可选字段的字段级收窄（与 Rust `req_entry_str`/`opt_entry_str` 同口径）。 */
function stepsEntryOk(item: unknown, kind: "learningPaths" | "combos" | "advanced"): boolean {
  if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
  const id = "id" in item ? item.id : undefined;
  const title = "title" in item ? item.title : undefined;
  if (!isNonEmptyStr(id) || !isNonEmptyStr(title)) return false;
  if (kind === "learningPaths") {
    const goal = "goal" in item ? item.goal : undefined;
    if (!isNonEmptyStr(goal)) return false;
  } else {
    const when = "when" in item ? item.when : undefined;
    if (!isNonEmptyStr(when)) return false;
  }
  if (kind === "advanced") {
    const level = "level" in item ? item.level : undefined;
    const tip = "tip" in item ? item.tip : undefined;
    if (level !== undefined && typeof level !== "string") return false;
    if (tip !== undefined && typeof tip !== "string") return false;
  }
  return true;
}

function validateSteps(
  raw: unknown,
  kind: "learningPaths" | "combos" | "advanced",
  findSet: ReadonlySet<string>,
): boolean {
  if (raw === undefined) return true;
  if (!Array.isArray(raw)) return false;
  const stepText = kind === "learningPaths" ? "why" : "note";
  for (const item of raw) {
    if (!stepsEntryOk(item, kind)) return false;
    // stepsEntryOk 已保证 item 为对象；steps 必须存在且为数组。
    const steps = (item as { steps?: unknown }).steps;
    if (!Array.isArray(steps)) return false;
    for (const step of steps) {
      if (typeof step !== "object" || step === null || !("cmd" in step)) return false;
      if (!stepCmdOk(step.cmd, findSet)) return false;
      if (!isNonEmptyStr(step[stepText])) return false;
      if (kind === "learningPaths" && "tryIt" in step && step.tryIt !== undefined && typeof step.tryIt !== "string") return false;
    }
  }
  return true;
}

/**
 * 远程 payload → CheatSheetData（与 Rust `validate_payload` 同口径的二次校验）：
 * schema=1、ompVersion/generatedAt 非空；斜杠分组 group、命令 aliases/args/tag、
 * cli 的 args/zh/tag、两边的 examples 必须存在且类型正确（空字符串允许）；
 * 斜杠命令 name/zh 非空、示例 1–3 条且首 token 为 /name 或别名、name 全局唯一；
 * cli 名称唯一、示例以 `omp ` 开头且第二 token 等于命令名；pinned 每项能在 slash 中
 * 找到；details key 必须在 slash 名里存在、params token 必须出现在该命令 args 中；
 * combos/advanced/learningPaths 每步 cmd 首 token 必须能 find 到。任一条失败整体返回 null。
 */
export function validateAndConvert(payload: CheatSheetPayload): CheatSheetData | null {
  const p = payload;
  if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
  if (p.schema !== 1) return null;
  if (typeof p.ompVersion !== "string" || p.ompVersion.trim() === "") return null;
  if (typeof p.generatedAt !== "string" || p.generatedAt.trim() === "") return null;
  if (!Array.isArray(p.slashGroups) || p.slashGroups.length === 0) return null;

  const findSet = new Set<string>();
  const nameSet = new Set<string>();
  const argsByNorm = new Map<string, string>();
  const slashGroups: CheatSheetData["slashGroups"] = [];

  for (const group of p.slashGroups) {
    if (typeof group !== "object" || group === null || typeof group.group !== "string" || !Array.isArray(group.commands)) {
      return null;
    }
    const commands: CheatSheetData["slashGroups"][number]["commands"] = [];
    for (const cmd of group.commands) {
      if (typeof cmd !== "object" || cmd === null) return null;
      const { name, zh, aliases, args, tag, examples } = cmd;
      if (typeof name !== "string" || name.trim() === "" || typeof zh !== "string" || zh.trim() === "") return null;
      if (!isStrArr(aliases) || typeof args !== "string" || typeof tag !== "string") return null;
      if (!isStrArr(examples) || examples.length < 1 || examples.length > 3) return null;
      const allowed = new Set([`/${name.toLowerCase()}`, ...aliases.map((a) => `/${norm(a)}`)]);
      if (!examples.every((ex) => allowed.has((ex.trim().split(/\s+/)[0] ?? "").toLowerCase()))) return null;
      const n = norm(name);
      if (nameSet.has(n)) return null;
      nameSet.add(n);
      findSet.add(n);
      argsByNorm.set(n, args);
      for (const a of aliases) findSet.add(norm(a));
      const entry: CheatSheetData["slashGroups"][number]["commands"][number] = { name, aliases, args, zh, tag, examples };
      if (typeof cmd.since === "string" && cmd.since.trim() !== "") entry.since = cmd.since;
      commands.push(entry);
    }
    slashGroups.push({ group: group.group, commands });
  }

  if (!Array.isArray(p.cliCommands)) return null;
  const cliNames = new Set<string>();
  const cliCommands: CheatSheetData["cliCommands"] = [];
  for (const cli of p.cliCommands) {
    if (typeof cli !== "object" || cli === null) return null;
    const { name, args, zh, tag, examples } = cli;
    if (typeof name !== "string" || name.trim() === "") return null;
    if (typeof args !== "string" || typeof zh !== "string" || typeof tag !== "string") return null;
    if (!isStrArr(examples) || examples.length === 0) return null;
    const ok = examples.every((ex) => {
      const toks = ex.trim().split(/\s+/);
      return toks[0] === "omp" && toks[1] === name;
    });
    if (!ok) return null;
    if (cliNames.has(name.toLowerCase())) return null;
    cliNames.add(name.toLowerCase());
    const entry: CheatSheetData["cliCommands"][number] = { name, args, zh, tag, examples };
    if (typeof cli.since === "string" && cli.since.trim() !== "") entry.since = cli.since;
    cliCommands.push(entry);
  }

  let pinned: string[] = [];
  if (p.pinned !== undefined) {
    if (!isStrArr(p.pinned)) return null;
    pinned = p.pinned;
    if (!pinned.every((item) => findSet.has(norm(item)))) return null;
  }

  if (p.details !== undefined) {
    if (typeof p.details !== "object" || p.details === null || Array.isArray(p.details)) return null;
    for (const [key, detail] of Object.entries(p.details)) {
      const args = argsByNorm.get(norm(key));
      if (args === undefined) return null;
      if (typeof detail !== "object" || detail === null) return null;
      if (detail.params !== undefined) {
        if (!Array.isArray(detail.params)) return null;
        for (const param of detail.params) {
          if (typeof param !== "object" || param === null || typeof param.token !== "string" || param.token.trim() === "") return null;
          if (typeof param.zh !== "string" || param.zh.trim() === "") return null;
          if (!args.includes(param.token)) return null;
        }
      }
    }
  }

  if (!validateSteps(p.combos, "combos", findSet)) return null;
  if (!validateSteps(p.advanced, "advanced", findSet)) return null;
  if (!validateSteps(p.learningPaths, "learningPaths", findSet)) return null;

  // combos/advanced/learningPaths 的条目与步骤必填字段已由上面的 validateSteps 同口径校验；
  // 此处仅整段透传数组本身（元素形状不再逐字段复查）。
  const learningPaths = Array.isArray(p.learningPaths) ? p.learningPaths : [];
  const combos = Array.isArray(p.combos) ? p.combos : [];
  const advanced = Array.isArray(p.advanced) ? p.advanced : [];
  return {
    ompVersion: p.ompVersion,
    pinned,
    slashGroups,
    cliCommands,
    learningPaths,
    combos,
    advanced,
  };
}

/** payload.details → CheatSheetView 的可选 prop 记录；无法安全读取时返回空记录（不抛错）。 */
export function detailsFromPayload(payload: unknown): Record<string, OmpCommandDetail> {
  if (typeof payload !== "object" || payload === null || !("details" in payload)) return {};
  const details = payload.details;
  if (typeof details !== "object" || details === null || Array.isArray(details)) return {};
  const out: Record<string, OmpCommandDetail> = {};
  for (const [key, detail] of Object.entries(details)) {
    if (typeof detail !== "object" || detail === null) continue;
    const when = "when" in detail && typeof detail.when === "string" ? detail.when : "";
    const entry: OmpCommandDetail = { when };
    if ("cautions" in detail && isStrArr(detail.cautions)) entry.cautions = detail.cautions;
    if ("params" in detail && Array.isArray(detail.params)) {
      const params: { token: string; zh: string }[] = [];
      for (const param of detail.params) {
        if (typeof param === "object" && param !== null && "token" in param && "zh" in param && typeof param.token === "string" && typeof param.zh === "string") {
          params.push({ token: param.token, zh: param.zh });
        }
      }
      entry.params = params;
    }
    if ("related" in detail && isStrArr(detail.related)) entry.related = detail.related;
    out[key] = entry;
  }
  return out;
}

/** 远程结果 → 可注入 bundle 与来源标签；builtin（或二次校验失败）返回 undefined 让调用方用静态内置数据兜底。 */
export function remoteToCheatSheet(result: CheatSheetRemoteResult): {
  data: CheatSheetData | undefined;
  sourceLabel: string | undefined;
  details: Record<string, OmpCommandDetail> | undefined;
} {
  if (result.source === "builtin" || result.payload == null) {
    return { data: undefined, sourceLabel: undefined, details: undefined };
  }
  const data = validateAndConvert(result.payload);
  if (data === null) return { data: undefined, sourceLabel: undefined, details: undefined };
  const version = data.ompVersion;
  const sourceLabel =
    result.source === "remote"
      ? `远程最新 · ${version}${result.verified ? " · 已验签" : ""}`
      : `本地缓存 · ${version}`;
  return { data, sourceLabel, details: detailsFromPayload(result.payload) };
}

/** 内置兜底 bundle（具体常量由 CheatSheetView 的 DEFAULT_CHEATSHEET_DATA 定义，这里只做转发引用以便单测）。 */
export { DEFAULT_CHEATSHEET_DATA as BUILTIN_CHEATSHEET_DATA };
