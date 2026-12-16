/**
 * CheatSheetView 测试：开始页（默认）、复制成功/失败反馈、版本提示、分组引导、组合/高阶用法与过滤。
 * 剪贴板用 navigator.clipboard 桩，不触碰系统剪贴板。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { OMP_COMMANDS, OMP_VERSION } from "../ompCommands";
import { OMP_CLI_COMMANDS } from "../ompCliCommands";
import { OMP_COMBOS } from "../ompCombos";
import { OMP_ADVANCED } from "../ompAdvanced";
import { OMP_LEARNING_PATHS } from "../ompLearningPaths";
import { CheatSheetView, DEFAULT_CHEATSHEET_DATA, type CheatSheetData } from "./CheatSheetView";

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

function renderDialog(installedVersion: string | null = null) {
  render(<CheatSheetView installedVersion={installedVersion} />);
}

beforeEach(() => {
  stubClipboard(vi.fn().mockResolvedValue(undefined));
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("版本提示", () => {
  it("已安装版本与基准不一致时提示，一致或未知时不提示", () => {
    const { unmount } = render(
      <CheatSheetView installedVersion="18.11.1" />,
    );
    expect(
      screen.getByText(`你安装的是 18.11.1，速查基于 ${OMP_VERSION}，个别命令可能有差异`),
    ).toBeInTheDocument();
    unmount();

    renderDialog(OMP_VERSION);
    expect(screen.queryByText(/个别命令可能有差异/)).toBeNull();
    unmount();
  });
});

describe("开始页（默认）", () => {
  it("默认进入开始页，能看到三步说明、意图按钮、每天必用与第一条路径入口", () => {
    renderDialog();
    expect(screen.getByText(/在下面搜命令或中文/)).toBeInTheDocument();
    expect(screen.getByText("点「复制」")).toBeInTheDocument();
    expect(screen.getByText(/粘贴到 omp 会话里回车/)).toBeInTheDocument();
    expect(screen.getByText("我想要…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "换个模型" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开新会话" })).toBeInTheDocument();
    expect(screen.getByText("每天必用")).toBeInTheDocument();
    expect(screen.getByText("进阶玩法")).toBeInTheDocument();
    // 每天必用卡片含命令名、中文说明与常显复制按钮（不依赖悬停）。
    const copyBtn = document.querySelector('button[aria-label="复制 /compact"]');
    expect(copyBtn).not.toBeNull();
    const firstPath = OMP_LEARNING_PATHS[0];
    expect(screen.getByText(firstPath.title)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始看" })).toBeInTheDocument();
  });

  it("点意图按钮会跳到对应分段并填入能命中的搜索词", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "换个模型" }));
    expect((screen.getByLabelText("过滤命令") as HTMLInputElement).value).toBe("换模型");
    expect(screen.getByRole("button", { name: "复制 /switch" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "开始" }));
    fireEvent.click(screen.getByRole("button", { name: "并行多干活" }));
    expect(screen.getByRole("button", { name: "复制 /vibe" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "开始" }));
    fireEvent.click(screen.getByRole("button", { name: "排查问题" }));
    expect(screen.getByRole("heading", { name: "排查问题、看日志" })).toBeInTheDocument();
  });

  it("点每天必用卡片跳到斜杠命令段定位该命令，卡片内复制不触发跳转", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    const card = screen.getByRole("button", { name: "查看 /compact 的完整说明" });
    fireEvent.click(within(card).getByRole("button", { name: "复制 /compact" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("/compact");
    // 仍停留在开始页（复制按钮不冒泡触发卡片跳转）。
    expect(screen.getByText("每天必用")).toBeInTheDocument();
    fireEvent.click(card);
    expect((screen.getByLabelText("过滤命令") as HTMLInputElement).value).toBe("compact");
  });

  it("开始页直接搜索「压缩」会自动切到斜杠段并能复制（不依赖先点分段）", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    // 默认就在开始页，不点任何分段、直接在搜索框输入中文。
    expect(screen.getByText(/在下面搜命令或中文/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "压缩" } });
    const btn = screen.getByRole("button", { name: "复制 /compact" });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("/compact");
  });

  it("无匹配时可清除筛选回到开始页", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "不存在的命令xyz" } });
    expect(screen.getByText("没有匹配的命令")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect((screen.getByLabelText("过滤命令") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/在下面搜命令或中文/)).toBeInTheDocument();
  });
});

describe("斜杠分组引导", () => {
  it("斜杠段每个有映射的分组标题下有一句中文引导，列表行有展开提示", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));
    expect(screen.getByText(/聊太久快装不下时来这里/)).toBeInTheDocument();
    expect(screen.getByText(/换模型、调档位、看额度/)).toBeInTheDocument();
    expect(screen.getAllByText("点开看场景").length).toBeGreaterThan(0);
    // 搜索框 placeholder 含中文意图示例。
    expect((screen.getByLabelText("过滤命令") as HTMLInputElement).placeholder).toContain("压缩");
    // 复制按钮常显：DOM 存在即可（不依赖悬停才出现，样式逻辑见 CheatSheet.css 的 .cheatsheet-actions）。
    expect(document.querySelector('button[aria-label="复制 /compact"]')).not.toBeNull();
  });
});

describe("高阶用法", () => {
  it("高阶段渲染全部场景、场景说明与小提示，并可按关键词过滤", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "高阶用法" }));
    const item = OMP_ADVANCED[0];
    expect(screen.getByRole("heading", { name: new RegExp(item.title) })).toBeInTheDocument();
    expect(screen.getByText(item.when)).toBeInTheDocument();
    if (item.tip !== undefined) {
      expect(screen.getByText(item.tip)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: `复制全部：${item.title}` }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith(item.steps.map((s) => s.cmd).join("\n"));

    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "不存在的场景xyz" } });
    expect(screen.getByText("没有匹配的高阶玩法")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(screen.getByText(/在下面搜命令或中文/)).toBeInTheDocument();
  });
});

describe("复制", () => {
  it("复制命令名成功后按钮变为已复制并在 1.5 秒后还原", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));

    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "delete" } });
    const btn = screen.getByRole("button", { name: "复制 /delete" });
    fireEvent.click(btn);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("/delete");
    expect(btn).toHaveTextContent("已复制");

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(btn).toHaveTextContent("复制");
  });

  it("有参数的命令提供含参数模板复制，写原文参数提示", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));

    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "compact" } });
    fireEvent.click(screen.getByRole("button", { name: "复制 /compact 的含参数模板" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("/compact [soft|remote|snapcompact|handoff] [focus]");
  });

  it("新命令可搜索并复制 /unpin 参数模板，zsh 出现在终端段", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));

    const filter = screen.getByLabelText("过滤命令");
    fireEvent.change(filter, { target: { value: "/unpin" } });
    fireEvent.click(screen.getByRole("button", { name: "复制 /unpin 的含参数模板" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("/unpin [session id]");

    fireEvent.click(screen.getByRole("button", { name: "终端子命令" }));
    fireEvent.change(filter, { target: { value: "zsh" } });
    expect(screen.getByRole("button", { name: "复制 omp zsh" })).toBeInTheDocument();
  });

  it("复制失败显示可见提示而不是已复制", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error("denied"));
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));

    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "delete" } });
    fireEvent.click(screen.getByRole("button", { name: "复制 /delete" }));
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("复制失败");
    expect(screen.getByRole("button", { name: "复制 /delete" })).toHaveTextContent("复制");
  });
});

describe("使用示例", () => {
  it("命令行下方列出可复制的示例", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "effort" } });
    const compact = OMP_COMMANDS.flatMap((g) => g.commands).find((c) => c.name === "effort");
    if (compact === undefined) throw new Error("找不到 effort");
    // 详情默认折叠：点行展开后再断言示例按钮（学习路径段也有 /effort 链接，限定 cmd-row）。
    const row = screen.getByText("/effort", { selector: ".cmd-cmd" }).closest(".cmd-row") as HTMLElement;
    fireEvent.click(row);
    fireEvent.click(screen.getByRole("button", { name: "复制示例 /effort high" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("/effort high");
  });
});

describe("终端命令", () => {
  it("终端命令页列出子命令、示例，并可复制", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "终端子命令" }));
    expect(document.querySelector(".page-sub")?.textContent).toContain(
      `${OMP_CLI_COMMANDS.length} 个终端子命令`,
    );
    const bench = OMP_CLI_COMMANDS.find((c) => c.name === "bench");
    if (bench === undefined) throw new Error("找不到 bench");
    expect(screen.getByRole("button", { name: "复制 omp bench" })).toBeInTheDocument();
    // 首示例直接展示在 cmd-mid（cmd-ex），复制走复制行；更多示例才有逐条复制。
    expect(screen.getByText(bench.examples[0])).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `复制示例 ${bench.examples[1]}` }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith(bench.examples[1]);

    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "worktree" } });
    expect(screen.getByRole("button", { name: "复制 omp worktree" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "复制 omp bench" })).toBeNull();
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "不存在的子命令xyz" } });
    expect(screen.getByText("没有匹配的终端子命令")).toBeInTheDocument();
  });
});

describe("常用分组", () => {
  it("空查询时顶部显示常用分组，过滤时隐藏且不重复行", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));
    const groups = [...document.querySelectorAll(".cheatsheet-group")];
    expect(groups.length).toBeGreaterThan(1);
    expect(groups[0].querySelector(".cheatsheet-group-title")?.textContent).toMatch(/^常用/);
    // 置顶行与原分组行重复出现（全局 getAllByRole 要遍历数千节点，用 aria-label 属性查询替代，约快 100 倍）
    const copyButtons = (root: ParentNode): number =>
      root.querySelectorAll('button[aria-label="复制 /compact"]').length;
    expect(copyButtons(document)).toBe(2);
    expect(copyButtons(groups[0])).toBe(1);

    // 过滤框在工具栏内：限定 within 范围，避免对数千节点做可访问性遍历
    const toolbar = document.querySelector(".cheatsheet-toolbar");
    if (!(toolbar instanceof HTMLElement)) throw new Error("找不到工具栏");
    fireEvent.change(within(toolbar).getByLabelText("过滤命令"), { target: { value: "compact" } });
    expect(screen.queryByText(/^常用/, { selector: ".cheatsheet-group-title" })).toBeNull();
    expect(copyButtons(document)).toBe(1);
  });
});

describe("组合用法", () => {
  it("切换视图后按场景展示，复制全部按换行拼接各步", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "组合用法" }));
    const combo = OMP_COMBOS[0];
    expect(screen.getByRole("heading", { name: combo.title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `复制全部：${combo.title}` }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith(combo.steps.map((s) => s.cmd).join("\n"));
  });

  it("过滤在组合视图下作用于场景标题与步骤", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "组合用法" }));
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "/memory" } });
    expect(screen.getByRole("heading", { name: "记忆库维护" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "上下文快满了" })).toBeNull();

    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "不存在的场景xyz" } });
    expect(screen.getByText("没有匹配的场景")).toBeInTheDocument();
  });
});

describe("注入数据 bundle（远程 cheatsheet.json 注入点）", () => {
  /** 用默认 bundle 派生一份带 since 的注入数据（模拟远程最新）。 */
  function remoteLikeData(): CheatSheetData {
    const slashGroups = DEFAULT_CHEATSHEET_DATA.slashGroups.map((g) => ({
      ...g,
      commands: g.commands.map((c) =>
        c.name === "compact" ? { ...c, since: "19.7.0" } : c,
      ),
    }));
    const cliCommands = [
      ...DEFAULT_CHEATSHEET_DATA.cliCommands,
      { name: "secrets", args: "", zh: "管理密钥", tag: "配置", examples: ["omp secrets"], since: "19.7.0" },
    ];
    return {
      ...DEFAULT_CHEATSHEET_DATA,
      ompVersion: "19.7.0",
      slashGroups,
      cliCommands,
    };
  }

  it("注入 bundle 时页头用其版本号、显示来源标签与刷新按钮，版本提示按其基准判断", () => {
    const onRefresh = vi.fn();
    render(
      <CheatSheetView
        installedVersion="19.7.0"
        data={remoteLikeData()}
        sourceLabel="远程最新 · 19.7.0"
        onRefreshRemote={onRefresh}
      />,
    );
    expect(screen.getByText("远程最新 · 19.7.0")).toBeInTheDocument();
    expect(screen.getByText("omp 19.7.0")).toBeInTheDocument();
    // 与注入基准一致时不提示个别命令可能有差异。
    expect(screen.queryByText(/个别命令可能有差异/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "刷新远程数据" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("注入带 since 的斜杠/终端命令会显示「19.7.0 新增」徽章，无 since 的不显示", () => {
    render(<CheatSheetView data={remoteLikeData()} />);
    fireEvent.click(screen.getByRole("button", { name: "斜杠命令" }));
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "compact" } });
    expect(screen.getAllByText("19.7.0 新增").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "终端子命令" }));
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "secrets" } });
    expect(screen.getAllByRole("button", { name: "复制 omp secrets" }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("19.7.0 新增").length).toBeGreaterThan(0);
  });

  it("残缺的注入路径/组合数据（缺 title 等）搜索与渲染不崩溃", () => {
    const broken = {
      ...DEFAULT_CHEATSHEET_DATA,
      learningPaths: [
        { id: "broken-path", steps: [{ cmd: "/new", tryIt: "/new" }] },
      ] as unknown as typeof DEFAULT_CHEATSHEET_DATA.learningPaths,
      combos: [
        { id: "broken-combo", steps: [{ cmd: "/new" }] },
      ] as unknown as typeof DEFAULT_CHEATSHEET_DATA.combos,
    };
    render(<CheatSheetView data={broken} />);
    // 开始页（首条路径）与带搜索词的路径过滤都不应因缺字段抛 TypeError。
    fireEvent.click(screen.getByRole("button", { name: "学习路径" }));
    fireEvent.change(screen.getByLabelText("过滤命令"), { target: { value: "开局" } });
    expect(screen.queryByText("broken-path")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "组合用法" }));
    expect(screen.queryByText("没有匹配的场景")).toBeInTheDocument();
  });

  it("缺省（不注入）时无来源标签、无刷新按钮，仍用静态数据渲染", () => {
    renderDialog();
    expect(screen.queryByRole("button", { name: "刷新远程数据" })).toBeNull();
    expect(screen.getByRole("button", { name: "换个模型" })).toBeInTheDocument();
  });
});
