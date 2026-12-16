/**
 * 高阶用法单测：数量与唯一性、每步引用的命令必须存在于 OMP_COMMANDS（含别名）、过滤行为。
 */
import { describe, expect, it } from "vitest";
import { findOmpCommand } from "./ompCommands";
import { OMP_ADVANCED, filterOmpAdvanced, findUnknownAdvancedStep } from "./ompAdvanced";

describe("OMP_ADVANCED", () => {
  it("至少 6 条，id 与标题唯一", () => {
    expect(OMP_ADVANCED.length).toBeGreaterThanOrEqual(6);
    expect(new Set(OMP_ADVANCED.map((c) => c.id)).size).toBe(OMP_ADVANCED.length);
    expect(new Set(OMP_ADVANCED.map((c) => c.title)).size).toBe(OMP_ADVANCED.length);
  });

  it("每条都有中文场景、难度标签与中文建议，且至少两步", () => {
    for (const item of OMP_ADVANCED) {
      expect(item.steps.length).toBeGreaterThanOrEqual(2);
      expect(item.when.length).toBeGreaterThan(0);
      expect(item.level.length).toBeGreaterThan(0);
      expect(item.tip?.length ?? 0).toBeGreaterThan(0);
      for (const step of item.steps) {
        expect(step.cmd.startsWith("/")).toBe(true);
        expect(step.note.length).toBeGreaterThan(0);
      }
    }
  });

  it("每步第一个 token 都能在 findOmpCommand 查到（含别名）", () => {
    for (const item of OMP_ADVANCED) {
      expect(findUnknownAdvancedStep(item)).toBeUndefined();
    }
  });

  it("命令查找命中的是命令名或别名本身", () => {
    expect(findOmpCommand("/worktree")?.name).toBe("wt");
    expect(findOmpCommand("不存在的命令")).toBeUndefined();
  });
});

describe("filterOmpAdvanced", () => {
  it("空查询返回原数组", () => {
    expect(filterOmpAdvanced(OMP_ADVANCED, "")).toBe(OMP_ADVANCED);
    expect(filterOmpAdvanced(OMP_ADVANCED, "   ")).toBe(OMP_ADVANCED);
  });

  it("命中标题、场景、建议与步骤命令", () => {
    expect(filterOmpAdvanced(OMP_ADVANCED, "预算").map((c) => c.id)).toContain("goal-budget");
    expect(filterOmpAdvanced(OMP_ADVANCED, "/prewalk").map((c) => c.id)).toContain(
      "prewalk-handover",
    );
    expect(filterOmpAdvanced(OMP_ADVANCED, "省钱").map((c) => c.id)).toContain(
      "modelpreset-switch",
    );
  });

  it("无命中返回空数组", () => {
    expect(filterOmpAdvanced(OMP_ADVANCED, "不存在的场景xyz")).toEqual([]);
  });
});
