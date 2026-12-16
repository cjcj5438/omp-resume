/** cheatsheetRemote 纯函数校验：合法转换、非法 payload 整体回退、details 透传、来源标签。 */
import { describe, expect, it } from "vitest";
import { detailsFromPayload, remoteToCheatSheet, validateAndConvert } from "./cheatsheetRemote";
import type { CheatSheetPayload } from "./types";

function validPayload(): CheatSheetPayload {
  return {
    schema: 1,
    ompVersion: "19.7.0",
    generatedAt: "2026-01-01T00:00:00.000Z",
    slashGroups: [
      {
        group: "会话",
        commands: [
          { name: "new", aliases: ["n"], args: "", zh: "开始一个新会话", tag: "会话", examples: ["/new"] },
          { name: "compact", aliases: [], args: "<重点>", zh: "压缩上下文", tag: "上下文", examples: ["/compact <重点>"] },
        ],
      },
    ],
    details: {
      compact: { when: "上下文快满时", params: [{ token: "<重点>", zh: "要保留的重点" }] },
    },
    cliCommands: [{ name: "bench", aliases: [], args: "", zh: "跑分", tag: "核心", examples: ["omp bench"] }],
    pinned: ["new"],
    learningPaths: [{ id: "p1", title: "入门", goal: "会用", steps: [{ cmd: "new", why: "干净开局", tryIt: "/new" }] }],
    combos: [{ id: "c1", title: "开局", when: "接任务时", steps: [{ cmd: "/new", note: "先开新会话" }] }],
    advanced: [],
  };
}

describe("validateAndConvert", () => {
  it("合法 payload 转成 CheatSheetData", () => {
    const data = validateAndConvert(validPayload());
    expect(data).not.toBeNull();
    expect(data?.ompVersion).toBe("19.7.0");
    expect(data?.pinned).toEqual(["new"]);
    expect(data?.slashGroups[0].commands.map((c) => c.name)).toEqual(["new", "compact"]);
    expect(data?.cliCommands[0].name).toBe("bench");
  });

  it("重复命令名返回 null", () => {
    const p = validPayload();
    p.slashGroups[0].commands.push({ name: "new", aliases: [], args: "", zh: "重复名", tag: "会话", examples: ["/new"] });
    expect(validateAndConvert(p)).toBeNull();
  });

  it("示例首 token 不符返回 null", () => {
    const p = validPayload();
    p.slashGroups[0].commands[1].examples = ["/other <重点>"];
    expect(validateAndConvert(p)).toBeNull();
  });

  it("pinned 悬空返回 null", () => {
    const p = validPayload();
    p.pinned = ["does-not-exist"];
    expect(validateAndConvert(p)).toBeNull();
  });

  it("details 参数 token 不在 args 里返回 null", () => {
    const p = validPayload();
    p.details = { compact: { when: "x", params: [{ token: "--force", zh: "强行" }] } };
    expect(validateAndConvert(p)).toBeNull();
  });

  it("cli 示例不以 omp <name> 开头返回 null", () => {
    const p = validPayload();
    p.cliCommands[0].examples = ["/bench"];
    expect(validateAndConvert(p)).toBeNull();
  });

  it("删除必填字段返回 null（与 Rust 写缓存前拒绝同口径）", () => {
    const strip = (mutate: (p: CheatSheetPayload) => void) => {
      const p = validPayload();
      mutate(p);
      expect(validateAndConvert(p)).toBeNull();
    };

    strip((p) => {
      delete (p.slashGroups[0].commands[0] as Partial<CheatSheetPayload["slashGroups"][number]["commands"][number]>).aliases;
    });
    strip((p) => {
      delete (p.slashGroups[0].commands[0] as Partial<CheatSheetPayload["slashGroups"][number]["commands"][number]>).args;
    });
    strip((p) => {
      delete (p.slashGroups[0].commands[0] as Partial<CheatSheetPayload["slashGroups"][number]["commands"][number]>).tag;
    });
    strip((p) => {
      delete (p.slashGroups[0].commands[0] as Partial<CheatSheetPayload["slashGroups"][number]["commands"][number]>).examples;
    });
    strip((p) => {
      delete (p.slashGroups[0] as Partial<CheatSheetPayload["slashGroups"][number]>).group;
    });
    strip((p) => {
      delete (p.cliCommands[0] as Partial<CheatSheetPayload["cliCommands"][number]>).zh;
    });
  });

  it("learningPaths/combos 条目必填字段缺失返回 null（与 Rust 同口径）", () => {
    const strip = (mutate: (p: CheatSheetPayload) => void) => {
      const p = validPayload();
      mutate(p);
      expect(validateAndConvert(p)).toBeNull();
    };

    strip((p) => {
      delete (p.learningPaths[0] as Partial<CheatSheetPayload["learningPaths"][number]>).title;
    });
    strip((p) => {
      delete (p.learningPaths[0].steps[0] as Partial<CheatSheetPayload["learningPaths"][number]["steps"][number]>).why;
    });
    strip((p) => {
      delete (p.combos[0] as Partial<CheatSheetPayload["combos"][number]>).when;
    });
    strip((p) => {
      delete (p.combos[0].steps[0] as Partial<CheatSheetPayload["combos"][number]["steps"][number]>).note;
    });
  });
});

describe("detailsFromPayload / remoteToCheatSheet", () => {
  it("details 透传到 OmpCommandDetail 记录", () => {
    const details = detailsFromPayload(validPayload());
    expect(details.compact?.when).toBe("上下文快满时");
    expect(details.compact?.params).toEqual([{ token: "<重点>", zh: "要保留的重点" }]);
  });

  it("remote 结果带已验签标签，builtin 回退 undefined", () => {
    const remote = remoteToCheatSheet({ source: "remote", verified: true, payload: validPayload(), note: null });
    expect(remote.data?.ompVersion).toBe("19.7.0");
    expect(remote.sourceLabel).toBe("远程最新 · 19.7.0 · 已验签");
    expect(remote.details?.compact?.when).toBe("上下文快满时");

    const cache = remoteToCheatSheet({ source: "cache", verified: false, payload: validPayload(), note: null });
    expect(cache.sourceLabel).toBe("本地缓存 · 19.7.0");

    const builtin = remoteToCheatSheet({ source: "builtin", verified: false, payload: null, note: "x" });
    expect(builtin).toEqual({ data: undefined, sourceLabel: undefined, details: undefined });
  });
});
