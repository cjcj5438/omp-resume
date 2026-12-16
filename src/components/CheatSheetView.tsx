/**
 * omp 命令速查：默认「开始」页带新人，斜杠命令 / 终端子命令 / 学习路径 / 组合用法 / 高阶用法各一页，
 * 支持过滤与一键复制（复制按钮常显，新手不用猜怎么复制）。
 * 版本提示：传入本机已安装版本，与速查基准版本不一致时在头部提示一行。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  OMP_COMMANDS,
  OMP_PINNED_COMMANDS,
  OMP_VERSION,
  filterOmpCommands,
  type OmpCommand,
} from "../ompCommands";
import { findOmpDetail, type OmpCommandDetail } from "../ompCommandDetails";
import { OMP_CLI_COMMANDS, type OmpCliCommand } from "../ompCliCommands";
import { OMP_LEARNING_PATHS, type LearningPath } from "../ompLearningPaths";
import { OMP_COMBOS, filterOmpCombos, type OmpCombo } from "../ompCombos";
import { OMP_ADVANCED, filterOmpAdvanced, type OmpAdvanced } from "../ompAdvanced";
import { copyText } from "../clipboard";
import { EmptyState, Ico } from "./ui";
import { PageHeader, Seg } from "./page";
import { Check, ChevronDown, Search, SearchX } from "lucide-react";
import { useAlive } from "./useOmpOp";
import "./CheatSheet.css";

/**
 * 带 `since` 的命令视图：远程数据（cheatsheet.json）新增命令会带 since 版本号，
 * 本地类型改动未必跟上。sinceOf 用 `in` 收窄读取（字段不存在时不显示徽章），
 * 不对外部数据做未校验的断言。本地扩展类型仅供 bundle 接口兼容，集成阶段与上游类型对齐。
 */
type CmdWithSince = OmpCommand & { since?: string };
type CliWithSince = OmpCliCommand & { since?: string };

/** 可注入的数据 bundle：缺省时由静态 import 组装同一结构，远程最新优先、缓存/内置兜底由调用方决定。 */
export interface CheatSheetData {
  ompVersion: string;
  pinned: string[];
  slashGroups: { group: string; commands: CmdWithSince[] }[];
  cliCommands: CliWithSince[];
  learningPaths: LearningPath[];
  combos: OmpCombo[];
  advanced: OmpAdvanced[];
}

/** 缺省数据 bundle（静态 import）。 */
export const DEFAULT_CHEATSHEET_DATA: CheatSheetData = {
  ompVersion: OMP_VERSION,
  pinned: OMP_PINNED_COMMANDS,
  slashGroups: OMP_COMMANDS,
  cliCommands: OMP_CLI_COMMANDS,
  learningPaths: OMP_LEARNING_PATHS,
  combos: OMP_COMBOS,
  advanced: OMP_ADVANCED,
};

function sinceOf(item: object): string | undefined {
  if (!("since" in item)) return undefined;
  const value: unknown = item.since;
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** 版本是否不一致（与 bundle 的基准版本比较）：为空/未知不提示。 */
function versionMismatchFor(installed: string | null | undefined, base: string): boolean {
  const v = installed?.trim();
  return typeof v === "string" && v !== "" && v !== base;
}

/** 在任意分组中按名/别名查找命令（与全局 findOmpCommand 语义一致，用于注入数据）。 */
function findInGroups(groups: CheatSheetData["slashGroups"], name: string): CmdWithSince | undefined {
  const n = name.toLowerCase().replace(/^\/+/, "");
  for (const g of groups) {
    for (const c of g.commands) {
      if (c.name.toLowerCase() === n) return c;
      if (c.aliases.some((a) => a.toLowerCase() === n)) return c;
    }
  }
  return undefined;
}

interface CheatSheetViewProps {
  /** 本机已安装 omp 版本；null/缺省表示未知，不做版本提示。 */
  installedVersion?: string | null;
  /** 可注入数据 bundle；缺省用静态 import 组装的 DEFAULT_CHEATSHEET_DATA。 */
  data?: CheatSheetData;
  /** 命令详解注入；缺省用静态 OMP_COMMAND_DETAILS（remote 模式传 payload.details 转换后的记录）。 */
  details?: Record<string, OmpCommandDetail>;
  /** 数据来源标签（页头徽章区显示），如「远程最新 · 19.7.0」「本地缓存」「内置数据」。 */
  sourceLabel?: string;
  /** 手动刷新远程数据的回调入口；有则在页头徽章区显示「刷新远程数据」按钮。 */
  onRefreshRemote?: () => void;
}

type Seg = "start" | "slash" | "cli" | "paths" | "combos" | "advanced";

const SEGS: { key: Seg; label: string }[] = [
  { key: "start", label: "开始" },
  { key: "slash", label: "斜杠命令" },
  { key: "cli", label: "终端子命令" },
  { key: "paths", label: "学习路径" },
  { key: "combos", label: "组合用法" },
  { key: "advanced", label: "高阶用法" },
];

/** 斜杠命令分组引导（一句话，新手扫一眼就知道这组是干嘛的）：覆盖现有 12 个分组名，映射不到的组不显示。 */
const GROUP_GUIDE: Readonly<Record<string, string>> = {
  会话: "开哪个会话、换哪个会话、怎么收尾，看这一组。",
  上下文: "聊太久快装不下时来这里，能瘦身、能交接，别硬撑。",
  模式: "换一种干活方式：先计划、自主推进、并行派活，都在这里切。",
  "模型与推理": "换模型、调档位、看额度，钱花多还是少由这里决定。",
  "智能体与任务": "把活分给多个 agent、看谁在干什么、出事随时叫停。",
  工作区: "管代码目录和 git，改动先隔离再提交，比较稳妥。",
  协作分享: "把会话发给别人、或拉人实时一起看时用。",
  "插件·技能·MCP": "装插件、加技能、接外部工具，扩展 agent 的能力。",
  配置与登录: "账号、设置、本机连接这些基础配置都在这里。",
  诊断与统计: "出问题时看日志、看统计、查用量，先摸清楚再动手。",
  扩展命令: "随包自带的扩展命令，名字与内置命令一样直接敲。",
  应用: "退出、快捷键和应用本身的开关。",
};

/**
 * 「我想要…」意图入口：点击切到目标分段并填入能命中的搜索词。
 * 搜索词都对应 filterOmpCommands / filterOmpCombos 的真实匹配（已逐一核验非空）；
 * 带 _combo 后缀的意图直接跳「组合用法」并预填关键词。
 */
const INTENTS: { label: string; seg: Seg; query: string }[] = [
  { label: "开新会话", seg: "slash", query: "新会话" },
  { label: "上下文快满了", seg: "combos", query: "上下文" },
  { label: "换个模型", seg: "slash", query: "换模型" },
  { label: "并行多干活", seg: "slash", query: "并行" },
  { label: "先计划再执行", seg: "combos", query: "计划" },
  { label: "把活交接出去", seg: "combos", query: "交接" },
  { label: "排查问题", seg: "combos", query: "排查" },
  { label: "省钱看额度", seg: "slash", query: "额度" },
];

const COPIED_MS = 1500;
const FAILED_MS = 4000;

export function CheatSheetView({ installedVersion = null, data, details, sourceLabel, onRefreshRemote }: CheatSheetViewProps) {
  const bundle = data ?? DEFAULT_CHEATSHEET_DATA;
  const ompVersion = bundle.ompVersion;
  const [seg, setSeg] = useState<Seg>("start");
  const filterRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    filterRef.current?.focus();
  }, []);
  const [query, setQuery] = useState("");
  // 已复制按钮的 key（1.5 秒后还原）；复制失败改为同屏可见提示。
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const feedbackTimer = useRef<number | null>(null);
  const alive = useAlive();

  useEffect(
    () => () => {
      if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
    },
    [],
  );

  async function copy(key: string, text: string) {
    const ok = await copyText(text);
    if (!alive.current) return;
    if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
    if (!ok) {
      setCopied(null);
      setCopyFailed(true);
      feedbackTimer.current = window.setTimeout(() => setCopyFailed(false), FAILED_MS);
      return;
    }
    setCopyFailed(false);
    setCopied(key);
    feedbackTimer.current = window.setTimeout(() => setCopied(null), COPIED_MS);
  }

  /** 复制按钮：同一套「已复制 + Check 图标」时序，key 唯一即可。 */
  const copyButton = (key: string, text: string, label: string, aria: string): ReactNode => (
    <button
      type="button"
      className="cheatsheet-copy"
      aria-label={aria}
      title={aria}
      onClick={() => void copy(key, text)}
    >
      {copied === key ? <>已复制 <Ico icon={Check} size={12} /></> : label}
    </button>
  );

  /** 跨段跳到某条命令：切到斜杠段并把过滤框设成它。 */
  function jumpToCommand(name: string): void {
    setSeg("slash");
    setQuery(name);
  }

  /** 意图入口：跳到目标分段并填入能命中的搜索词。 */
  function jumpByIntent(target: Seg, queryText: string): void {
    setSeg(target);
    setQuery(queryText);
  }

  /** 清除筛选：清空搜索词并回到「开始」页。 */
  function clearFilter(): void {
    setQuery("");
    setSeg("start");
  }

  /**
   * 搜索框输入：开始页不是结果页，在这里输入非空词时切到「斜杠命令」段，
   * 否则三步入门里的「搜命令」看不到任何结果。其它分段保持各自过滤行为。
   */
  function handleQueryChange(value: string): void {
    setQuery(value);
    if (seg === "start" && value.trim() !== "") {
      setSeg("slash");
    }
  }

  const groups = useMemo(
    () => filterOmpCommands(bundle.slashGroups, query) as { group: string; commands: CmdWithSince[] }[],
    [bundle.slashGroups, query],
  );
  const combos = useMemo(() => filterOmpCombos(bundle.combos, query), [bundle.combos, query]);
  const advanced = useMemo(() => filterOmpAdvanced(bundle.advanced, query), [bundle.advanced, query]);
  const total = bundle.slashGroups.reduce((n, g) => n + g.commands.length, 0);
  const builtin = bundle.slashGroups.filter((g) => g.group !== "扩展命令").reduce((n, g) => n + g.commands.length, 0);
  const shown = groups.reduce((n, g) => n + g.commands.length, 0);
  const paths = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === "") return bundle.learningPaths;
    return bundle.learningPaths.filter(
      (p) =>
        (p.title ?? "").toLowerCase().includes(q) ||
        (p.goal ?? "").toLowerCase().includes(q) ||
        (p.steps ?? []).some((s) => (s.cmd ?? "").toLowerCase().includes(q) || (s.why ?? "").toLowerCase().includes(q)),
    );
  }, [bundle.learningPaths, query]);
  // 终端子命令：名称/参数/中文说明/示例做子串匹配（单组，保持字母序）。
  const cli = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === "") return bundle.cliCommands;
    return bundle.cliCommands.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.args.toLowerCase().includes(q) ||
        c.zh.toLowerCase().includes(q) ||
        c.examples.some((ex) => ex.toLowerCase().includes(q)),
    );
  }, [bundle.cliCommands, query]);
  // 空查询时在顶部加一个「常用」分组（引用同一批命令对象，不计入总数）；过滤时隐藏，避免重复行。
  // 置顶名单在注入数据里找不到的名字直接跳过（远程数据可能增删命令）。
  const pinnedGroup = useMemo(
    () => ({
      group: "常用",
      commands: bundle.pinned.map((n) => findInGroups(bundle.slashGroups, n)).filter((c) => c !== undefined),
    }),
    [bundle.pinned, bundle.slashGroups],
  );
  const displayGroups = query.trim() === "" ? [pinnedGroup, ...groups] : groups;
  const showStart = seg === "start";
  const showSlash = seg === "slash";
  const showCli = seg === "cli";
  const showPaths = seg === "paths";
  const showCombos = seg === "combos";
  const showAdvanced = seg === "advanced";
  const firstPath = bundle.learningPaths[0];
  const mismatch = versionMismatchFor(installedVersion, ompVersion);
  const matchText = query.trim() === "" ? null : `匹配 ${shown + cli.length} / ${total + bundle.cliCommands.length} 条`;
  const head = `基于 omp ${ompVersion} · 共 ${total} 条斜杠命令（内置 ${builtin} + 扩展 ${total - builtin}）· ${bundle.cliCommands.length} 个终端子命令`;

  return (
    <div className="view">
      <PageHeader
        kicker="工具 · 参考"
        title="速查表"
        sub={head}
        actions={
          <>
            <span className="badge badge-quiet">omp {ompVersion}</span>
            {sourceLabel !== undefined && sourceLabel !== "" ? (
              <span className="badge badge-quiet">{sourceLabel}</span>
            ) : null}
            {installedVersion !== null && !mismatch ? (
              <span className="badge badge-ok"><span className="dot ok" aria-hidden="true" />版本匹配</span>
            ) : null}
            {onRefreshRemote !== undefined ? (
              <button type="button" className="btn btn-ghost btn-small" onClick={() => onRefreshRemote()}>
                刷新远程数据
              </button>
            ) : null}
          </>
        }
      />
      <div className="cheatsheet-page">
      {mismatch ? (
        <p className="cheatsheet-version-note">
          你安装的是 {installedVersion}，速查基于 {ompVersion}，个别命令可能有差异
        </p>
      ) : null}
      <div className="cheatsheet-toolbar">
        <label className="search-box">
          <Ico icon={Search} size={14} />
          <input
            ref={filterRef}
            type="search"
            placeholder="搜命令或中文，如：压缩、换模型、定时、密钥"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            aria-label="过滤命令"
            data-autofocus
          />
        </label>
        <Seg label="速查分类" value={seg} onChange={setSeg} options={SEGS.map((s) => ({ value: s.key, label: s.label }))} />
        <span className="spacer" />
        <span className="meta">{matchText ?? `${shown + cli.length} 条 · ${bundle.cliCommands.length} 个终端子命令`}</span>
      </div>
      {copyFailed ? (
        <p className="cheatsheet-copy-error" role="status">
          复制失败：剪贴板不可用，请手动选择文本复制
        </p>
      ) : null}
      <div className="cheatsheet-list">
        {showStart ? (
          <>
            <section className="cheatsheet-start" aria-label="三步入门">
              <h3 className="cheatsheet-start-title">三步入门</h3>
              <div className="cheatsheet-steps3">
                <div className="cheatsheet-step3">
                  <span className="cheatsheet-step3-num" aria-hidden="true">1</span>
                  <p className="cheatsheet-step3-text">在下面搜命令或中文（比如「压缩」「换模型」）</p>
                </div>
                <div className="cheatsheet-step3">
                  <span className="cheatsheet-step3-num" aria-hidden="true">2</span>
                  <p className="cheatsheet-step3-text">点「复制」</p>
                </div>
                <div className="cheatsheet-step3">
                  <span className="cheatsheet-step3-num" aria-hidden="true">3</span>
                  <p className="cheatsheet-step3-text">粘贴到 omp 会话里回车</p>
                </div>
              </div>
            </section>
            <section className="cheatsheet-start" aria-label="我想要">
              <h3 className="cheatsheet-start-title">我想要…</h3>
              <div className="cheatsheet-intents">
                {INTENTS.map((intent) => (
                  <button
                    key={intent.label}
                    type="button"
                    className="cheatsheet-intent"
                    onClick={() => jumpByIntent(intent.seg, intent.query)}
                  >
                    {intent.label}
                  </button>
                ))}
              </div>
            </section>
            <section className="cheatsheet-start" aria-label="每天必用">
              <h3 className="cheatsheet-start-title">每天必用</h3>
              <div className="cheatsheet-daily-grid">
                {pinnedGroup.commands.map((c) => (
                  <div
                    key={c.name}
                    className="cheatsheet-daily-card"
                    role="button"
                    tabIndex={0}
                    aria-label={`查看 /${c.name} 的完整说明`}
                    onClick={() => jumpToCommand(c.name)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      if (e.target !== e.currentTarget) return;
                      e.preventDefault();
                      jumpToCommand(c.name);
                    }}
                  >
                    <span className="mono cmd-cmd">/{c.name}</span>
                    <span className="cheatsheet-daily-zh">{c.zh}</span>
                    {c.examples[0] !== undefined ? (
                      <span className="mono cheatsheet-daily-ex">{c.examples[0]}</span>
                    ) : null}
                    <span
                      className="cheatsheet-daily-copy"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {copyButton(`daily:${c.name}`, `/${c.name}`, "复制", `复制 /${c.name}`)}
                    </span>
                  </div>
                ))}
              </div>
              <p className="cheatsheet-start-hint">点卡片跳到斜杠命令里看完整说明，点「复制」直接复制命令名。</p>
            </section>
            <section className="cheatsheet-start" aria-label="进阶玩法">
              <h3 className="cheatsheet-start-title">进阶玩法</h3>
              <div className="cheatsheet-advanced-preview">
                {bundle.advanced.slice(0, 3).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="cheatsheet-advanced-card"
                    onClick={() => jumpByIntent("advanced", item.title ?? "")}
                  >
                    <span className="cheatsheet-advanced-title">{item.title ?? ""}</span>
                    <span className="cheatsheet-advanced-when">{item.when ?? ""}</span>
                    <span className="badge badge-quiet">{item.level ?? ""}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => { setSeg("advanced"); setQuery(""); }}
              >
                看全部高阶用法
              </button>
            </section>
            {firstPath !== undefined ? (
              <section className="cheatsheet-firstpath" aria-label="第一条学习路径">
                <span className="cheatsheet-path-index" aria-hidden="true">1</span>
                <div className="cheatsheet-firstpath-body">
                  <h3 className="cheatsheet-firstpath-title">{firstPath.title ?? ""}</h3>
                  <p className="cheatsheet-combo-when">目标：{firstPath.goal ?? ""}</p>
                </div>
                <button
                  type="button"
                  className="cheatsheet-copy"
                  onClick={() => { setSeg("paths"); setQuery(""); }}
                >
                  开始看
                </button>
              </section>
            ) : null}
          </>
        ) : null}
        {showPaths ? (
          <>
            {paths.length === 0 ? <div className="pane-note">没有匹配的路径</div> : null}
            {paths.map((p, pi) => {
              const prev = p.after === undefined ? undefined : bundle.learningPaths.find((x) => x.id === p.after);
              return (
                <section className="cheatsheet-combo cheatsheet-path" key={p.id}>
                  <header className="cheatsheet-combo-head">
                    <div>
                      <h3 className="cheatsheet-combo-title">
                        <span className="cheatsheet-path-index">{pi + 1}</span>
                        {p.title ?? ""}
                      </h3>
                      <p className="cheatsheet-combo-when">目标：{p.goal ?? ""}</p>
                      {prev !== undefined ? (
                        <p className="cheatsheet-path-after">建议先学：{prev.title ?? ""}</p>
                      ) : null}
                    </div>
                    {copyButton(
                      `path:${p.id}`,
                      (p.steps ?? []).map((s) => s.tryIt ?? "").join("\n"),
                      "复制全部",
                      `复制路径全部命令：${p.title ?? ""}`,
                    )}
                  </header>
                  <ol className="cheatsheet-steps">
                    {(p.steps ?? []).map((s, i) => (
                      <li className="cheatsheet-step" key={`${p.id}:${i}`}>
                        <button
                          type="button"
                          className="cheatsheet-link mono cheatsheet-step-cmd"
                          title={`查看 /${s.cmd ?? ""} 的完整说明`}
                          onClick={() => jumpToCommand(s.cmd ?? "")}
                        >
                          /{s.cmd ?? ""}
                        </button>
                        <span className="cheatsheet-step-note">{s.why ?? ""}</span>
                        {copyButton(`pathtry:${p.id}:${i}`, s.tryIt ?? "", "复制", `复制 ${s.tryIt ?? ""}`)}
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })}
          </>
        ) : null}
        {showSlash ? (
          <>
            {shown === 0 ? (
              <EmptyState
                icon={SearchX}
                title="没有匹配的命令"
                action={<button type="button" className="btn btn-ghost btn-small" onClick={clearFilter}>清除筛选</button>}
              >
                换个关键词，或清除筛选看全部。
              </EmptyState>
            ) : null}
            {displayGroups.map((g) => (
              <section className="cheatsheet-group" key={g.group}>
                <h3 className="cheatsheet-group-title">
                  {g.group}
                  <span className="cheatsheet-group-count">{g.commands.length}</span>
                </h3>
                {GROUP_GUIDE[g.group] !== undefined ? (
                  <p className="cheatsheet-group-guide">{GROUP_GUIDE[g.group]}</p>
                ) : null}
                <ul className="cheatsheet-rows">
                  {g.commands.map((c) => (
                    <CommandRow
                      key={`${g.group}:${c.name}`}
                      group={g.group}
                      command={c}
                      slashGroups={bundle.slashGroups}
                      details={details}
                      copied={copied}
                      copy={copy}
                      onJump={jumpToCommand}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </>
        ) : null}
        {showCli ? (
          <>
            {cli.length === 0 ? <EmptyState icon={SearchX} title="没有匹配的终端子命令" action={<button type="button" className="btn btn-ghost btn-small" onClick={clearFilter}>清除筛选</button>}>换个关键词，或清除筛选看全部。</EmptyState> : null}
            <section className="cheatsheet-group">
              <h3 className="cheatsheet-group-title">
                终端子命令<span className="cheatsheet-group-count">{cli.length}</span>
              </h3>
              <ul className="cheatsheet-rows">
                {cli.map((c) => (
                  <li className="cheatsheet-row" key={c.name}>
                    <div className="cmd-row">
                      <div className="cmd-left">
                        <span className="mono cmd-cmd">omp {c.name}</span>
                        <span className="mono cmd-alias">—</span>
                      </div>
                      <div className="cmd-mid">
                        <span className="cmd-desc">{c.zh}</span>
                        {c.examples.length > 0 ? <code className="cmd-ex">{c.examples[0]}</code> : null}
                      </div>
                      <span className="badge badge-quiet cmd-tag">{c.tag}</span>
                    </div>
                    {sinceOf(c) !== undefined ? (
                      <p className="cheatsheet-since-line"><span className="badge badge-quiet cheatsheet-since">{sinceOf(c)} 新增</span></p>
                    ) : null}
                    <div className="cheatsheet-line cheatsheet-copyline">
                      <span className="cheatsheet-actions">
                        {copyButton(`clicmd:${c.name}`, `omp ${c.name}`, "复制", `复制 omp ${c.name}`)}
                        {c.args
                          ? copyButton(
                              `clitpl:${c.name}`,
                              `omp ${c.name} ${c.args}`,
                              "参数",
                              `复制 omp ${c.name} 的参数模板`,
                            )
                          : null}
                      </span>
                    </div>
                    {c.examples.length > 1 ? (
                      <dl className="cheatsheet-detail">
                        <dt className="cheatsheet-label">更多示例</dt>
                        <dd>
                          <ul className="cheatsheet-examples">
                            {c.examples.slice(1).map((ex, i) => (
                              <li className="cheatsheet-example" key={`${c.name}:${i + 1}`}>
                                <span className="mono">{ex}</span>
                                {copyButton(`cli:${c.name}:${i + 1}`, ex, "复制", `复制示例 ${ex}`)}
                              </li>
                            ))}
                          </ul>
                        </dd>
                      </dl>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}
        {showCombos ? (
          <>
            {combos.length === 0 ? <EmptyState icon={SearchX} title="没有匹配的场景" action={<button type="button" className="btn btn-ghost btn-small" onClick={clearFilter}>清除筛选</button>}>换个关键词，或清除筛选看全部。</EmptyState> : null}
            {combos.map((combo) => (
              <section className="cheatsheet-combo" key={combo.id}>
                <header className="cheatsheet-combo-head">
                  <div>
                    <h3 className="cheatsheet-combo-title">{combo.title ?? ""}</h3>
                    <p className="cheatsheet-combo-when">{combo.when ?? ""}</p>
                  </div>
                  {copyButton(
                    `combo:${combo.id}`,
                    (combo.steps ?? []).map((s) => s.cmd ?? "").join("\n"),
                    "复制全部",
                    `复制全部：${combo.title ?? ""}`,
                  )}
                </header>
                <ol className="cheatsheet-steps">
                  {(combo.steps ?? []).map((s, i) => (
                    <li className="cheatsheet-step" key={`${combo.id}:${i}`}>
                      <span className="mono cheatsheet-step-cmd">{s.cmd ?? ""}</span>
                      <span className="cheatsheet-step-note">{s.note ?? ""}</span>
                      {copyButton(`step:${combo.id}:${i}`, s.cmd ?? "", "复制", `复制步骤：${s.cmd ?? ""}`)}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </>
        ) : null}
        {showAdvanced ? (
          <>
            {advanced.length === 0 ? (
              <EmptyState icon={SearchX} title="没有匹配的高阶玩法" action={<button type="button" className="btn btn-ghost btn-small" onClick={clearFilter}>清除筛选</button>}>
                换个关键词，或清除筛选看全部。
              </EmptyState>
            ) : null}
            {advanced.map((item) => (
              <section className="cheatsheet-combo cheatsheet-advanced" key={item.id}>
                <header className="cheatsheet-combo-head">
                  <div>
                    <h3 className="cheatsheet-combo-title">
                      {item.title ?? ""}
                      <span className="badge badge-quiet">{item.level ?? ""}</span>
                    </h3>
                    <p className="cheatsheet-combo-when">{item.when ?? ""}</p>
                    {item.tip !== undefined ? (
                      <p className="cheatsheet-advanced-tip">
                        <span className="cheatsheet-advanced-tip-label">小提示：</span>
                        {item.tip}
                      </p>
                    ) : null}
                  </div>
                  {copyButton(
                    `advanced:${item.id}`,
                    (item.steps ?? []).map((s) => s.cmd ?? "").join("\n"),
                    "复制全部",
                    `复制全部：${item.title ?? ""}`,
                  )}
                </header>
                <ol className="cheatsheet-steps">
                  {(item.steps ?? []).map((s, i) => (
                    <li className="cheatsheet-step" key={`${item.id}:${i}`}>
                      <span className="mono cheatsheet-step-cmd">{s.cmd ?? ""}</span>
                      <span className="cheatsheet-step-note">{s.note ?? ""}</span>
                      {copyButton(`advstep:${item.id}:${i}`, s.cmd ?? "", "复制", `复制步骤：${s.cmd ?? ""}`)}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </>
        ) : null}
      </div>
      <p className="cheatsheet-foot">
        <span>{builtin} 个内置斜杠命令 · {total - builtin} 个扩展命令 · {bundle.cliCommands.length} 个终端子命令</span>
        <span className="mono">更新于 omp {ompVersion} 数据</span>
      </p>
      </div>
    </div>
  );
}

interface CommandRowProps {
  group: string;
  command: CmdWithSince;
  slashGroups: CheatSheetData["slashGroups"];
  details?: Record<string, OmpCommandDetail>;
  copied: string | null;
  copy: (key: string, text: string) => Promise<void>;
  onJump: (name: string) => void;
}

/** 一条命令：三列 grid（命令+别名 / 说明+首示例 / tag 徽章）+ 点击展开详情。 */
function CommandRow({ group, command: c, slashGroups, details, copied, copy, onJump }: CommandRowProps): ReactNode {
  const detail = details !== undefined ? details[c.name] : findOmpDetail(c.name);
  const cmdKey = `cmd:${group}:${c.name}`;
  const tplKey = `tpl:${group}:${c.name}`;
  const [open, setOpen] = useState(false);
  const hasDetail =
    c.args !== "" ||
    c.aliases.length > 0 ||
    detail?.when !== undefined ||
    (detail?.params !== undefined && detail.params.length > 0) ||
    (detail?.cautions !== undefined && detail.cautions.length > 0) ||
    c.examples.length > 0 ||
    (detail?.related !== undefined && detail.related.length > 0);
  const aliasLine = c.aliases.length > 0 ? `别名 ${c.aliases.join("、")}` : "—";
  return (
    <li className="cheatsheet-row" key={c.name}>
      <div
        className="cmd-row"
        role="button"
        tabIndex={hasDetail ? 0 : undefined}
        aria-expanded={hasDetail ? open : undefined}
        onClick={() => { if (hasDetail) setOpen((v) => !v); }}
        onKeyDown={(e) => {
          if (!hasDetail) return;
          if (e.key !== "Enter" && e.key !== " ") return;
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          setOpen((v) => !v);
        }}
      >
        <div className="cmd-left">
          <span className="mono cmd-cmd">/{c.name}</span>
          <span className="mono cmd-alias">{aliasLine}</span>
        </div>
        <div className="cmd-mid">
          <span className="cmd-desc">{c.zh}</span>
          {c.examples.length > 0 ? <code className="cmd-ex">{c.examples[0]}</code> : null}
        </div>
        <span className="badge badge-quiet cmd-tag">{c.tag}</span>
      </div>
      {sinceOf(c) !== undefined ? (
        <p className="cheatsheet-since-line"><span className="badge badge-quiet cheatsheet-since">{sinceOf(c)} 新增</span></p>
      ) : null}
      <div className="cheatsheet-line cheatsheet-copyline">
        {hasDetail ? (
          <span className="cheatsheet-expand-hint" aria-hidden="true">
            {open ? "收起详情" : "点开看场景"}
            <span className={open ? "cheatsheet-chevron is-open" : "cheatsheet-chevron"}>
              <Ico icon={ChevronDown} size={12} />
            </span>
          </span>
        ) : null}
        <span className="cheatsheet-actions">
          <button
            type="button"
            className="cheatsheet-copy"
            aria-label={`复制 /${c.name}`}
            title={`复制 /${c.name}`}
            onClick={() => void copy(cmdKey, `/${c.name}`)}
          >
            {copied === cmdKey ? <>已复制 <Ico icon={Check} size={12} /></> : "复制"}
          </button>
          {c.args ? (
            <button
              type="button"
              className="cheatsheet-copy"
              aria-label={`复制 /${c.name} 的含参数模板`}
              title={`复制 /${c.name} ${c.args}`}
              onClick={() => void copy(tplKey, `/${c.name} ${c.args}`)}
            >
              {copied === tplKey ? <>已复制 <Ico icon={Check} size={12} /></> : "参数"}
            </button>
          ) : null}
        </span>
      </div>
      {hasDetail && open ? (
        <dl className="cheatsheet-detail">
          {sinceOf(c) !== undefined ? (
            <>
              <dt className="cheatsheet-label">新增于</dt>
              <dd className="cheatsheet-since-detail">{sinceOf(c)} 新增</dd>
            </>
          ) : null}
          {c.args ? (
            <>
              <dt className="cheatsheet-label">用法</dt>
              <dd className="mono cheatsheet-sig">
                /{c.name} {c.args}
              </dd>
            </>
          ) : null}
          {c.aliases.length > 0 ? (
            <>
              <dt className="cheatsheet-label">别名</dt>
              <dd className="cheatsheet-alias">{c.aliases.join("、")}</dd>
            </>
          ) : null}
          {detail?.when !== undefined ? (
            <>
              <dt className="cheatsheet-label">何时用</dt>
              <dd className="cheatsheet-when">{detail.when}</dd>
            </>
          ) : null}
          {detail?.params !== undefined && detail.params.length > 0 ? (
            <>
              <dt className="cheatsheet-label">参数</dt>
              <dd>
                <dl className="cheatsheet-params">
                  {detail.params.map((p) => (
                    <div className="cheatsheet-param" key={p.token}>
                      <dt>
                        <code className="mono">{p.token}</code>
                      </dt>
                      <dd>{p.zh}</dd>
                    </div>
                  ))}
                </dl>
              </dd>
            </>
          ) : null}
          {detail?.cautions !== undefined && detail.cautions.length > 0 ? (
            <>
              <dt className="cheatsheet-label">注意</dt>
              <dd>
                <ul className="cheatsheet-cautions">
                  {detail.cautions.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </dd>
            </>
          ) : null}
          {c.examples.length > 0 ? (
            <>
              <dt className="cheatsheet-label">示例</dt>
              <dd>
                <ul className="cheatsheet-examples">
                  {c.examples.map((ex, i) => (
                    <li className="cheatsheet-example" key={`${c.name}:${i}`}>
                      <span className="mono">{ex}</span>
                      <button
                        type="button"
                        className="cheatsheet-copy"
                        aria-label={`复制示例 ${ex}`}
                        title={`复制示例 ${ex}`}
                        onClick={() => void copy(`ex:${group}:${c.name}:${i}`, ex)}
                      >
                        {copied === `ex:${group}:${c.name}:${i}` ? <>已复制 <Ico icon={Check} size={12} /></> : "复制"}
                      </button>
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          ) : null}
          {detail?.related !== undefined && detail.related.length > 0 ? (
            <>
              <dt className="cheatsheet-label">相关</dt>
              <dd>
                <span className="cheatsheet-related">
                  {detail.related.map((r) => {
                    const target = findInGroups(slashGroups, r);
                    if (target === undefined) return null;
                    return (
                      <button
                        key={r}
                        type="button"
                        className="cheatsheet-link mono"
                        title={`查看 /${target.name} 的完整说明`}
                        onClick={() => onJump(target.name)}
                      >
                        /{target.name}
                      </button>
                    );
                  })}
                </span>
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}
    </li>
  );
}
