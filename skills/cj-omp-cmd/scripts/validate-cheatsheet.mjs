#!/usr/bin/env node
/**
 * cheatsheet.json 完整性校验（纯 Node 标准库）。
 * 用法: node skills/cj-omp-cmd/scripts/validate-cheatsheet.mjs [cheatsheet.json 路径]
 * 缺省路径为仓库根 cheatsheet.json（从本脚本位置向上推两级）。
 * 通过时逐项打印 OK 摘要并退出 0；失败时列出每条问题（命令名 + 原因）并退出 1。
 */
import { readFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..", "..", "..");
const target = process.argv[2] ? resolve(process.argv[2]) : join(repoRoot, "cheatsheet.json");

let doc;
try {
  doc = JSON.parse(readFileSync(target, "utf8"));
} catch (e) {
  console.error(`FAIL: 无法读取/解析 ${target}: ${e.message}`);
  process.exit(1);
}

const problems = [];
const fail = (where, msg) => problems.push(`${where}: ${msg}`);

// ---- 顶层 ----
if (doc.schema !== 1) fail("(顶层)", `schema 应为 1，实际 ${JSON.stringify(doc.schema)}`);
if (typeof doc.ompVersion !== "string" || doc.ompVersion.trim() === "")
  fail("(顶层)", "ompVersion 非空字符串缺失");

const slashGroups = Array.isArray(doc.slashGroups) ? doc.slashGroups : [];
const slashAll = [];
for (const g of slashGroups) for (const c of g.commands ?? []) slashAll.push(c);
const byNameOrAlias = new Map(); // 小写名/别名 -> 命令（与 findOmpCommand 一致：大小写不敏感）
const byName = new Map();
const slashNames = new Set();
for (const c of slashAll) {
  if (!c.name) { fail("(slash)", "命令 name 为空"); continue; }
  if (slashNames.has(c.name)) fail(`/${c.name}`, "slash name 重复");
  slashNames.add(c.name);
  byName.set(c.name, c);
  for (const k of [c.name, ...(c.aliases ?? [])]) byNameOrAlias.set(String(k).toLowerCase(), c);
}
const findCmd = (raw) => byNameOrAlias.get(String(raw).replace(/^\/+/, "").toLowerCase());
const firstToken = (s) => String(s ?? "").trim().split(/\s+/)[0] ?? "";

// ---- slash ----
for (const c of slashAll) {
  const label = c.name ? `/${c.name}` : "(slash 无名)";
  if (!c.name) continue;
  if (typeof c.zh !== "string" || c.zh.trim() === "") fail(label, "zh 为空");
  if (!Array.isArray(c.aliases) || c.aliases.some((a) => typeof a !== "string"))
    fail(label, "aliases 不是字符串数组");
  if (!Array.isArray(c.examples) || c.examples.length < 1 || c.examples.length > 3)
    fail(label, `examples 应为 1–3 条，实际 ${Array.isArray(c.examples) ? c.examples.length : "非数组"}`);
  else {
    const allowedHeads = new Set([
      `/${c.name}`,
      ...(Array.isArray(c.aliases) ? c.aliases.filter((a) => typeof a === "string") : []).map((a) => `/${a}`),
    ]);
    for (const ex of c.examples) {
      if (!allowedHeads.has(firstToken(ex)))
        fail(label, `示例首 token 不是 /name 或其别名: ${JSON.stringify(ex)}`);
    }
    const hasArgExample = c.examples.some((ex) => String(ex).trim().split(/\s+/).filter(Boolean).length > 1);
    if (c.args && !hasArgExample) fail(label, "args 非空但没有一条示例带参数");
    if (!c.args && c.examples.some((ex) => String(ex).trim().split(/\s+/).filter(Boolean).length > 1))
      fail(label, "args 为空但示例带了参数");
  }
}

// ---- cli ----
const cli = Array.isArray(doc.cliCommands) ? doc.cliCommands : [];
const cliNames = cli.map((c) => c.name);
if (new Set(cliNames).size !== cliNames.length) {
  const seen = new Set();
  for (const n of cliNames) { if (seen.has(n)) fail(`omp ${n}`, "cli 名称重复"); seen.add(n); }
}
// 与现有代码一致：JS 默认 sort()（UTF-16 码元序，下划线 U+005F 以此为准）
const sortedCli = [...cliNames].sort();
if (cliNames.some((n, i) => n !== sortedCli[i]))
  fail("(cli)", "cliCommands 未按 JS 字符串序排序（默认 sort()，下划线与现有代码一致）");
const cliSet = new Set(cliNames);
for (const c of cli) {
  const label = `omp ${c.name ?? "(无名)"}`;
  if (!c.name) { fail(label, "cli name 为空"); continue; }
  if (typeof c.zh !== "string" || c.zh.trim() === "") fail(label, "zh 为空");
  if (!Array.isArray(c.examples) || c.examples.length < 1)
    fail(label, "examples 至少 1 条");
  else for (const ex of c.examples) {
    if (!String(ex).startsWith("omp ")) { fail(label, `示例不以 omp 开头: ${JSON.stringify(ex)}`); continue; }
    const second = String(ex).trim().split(/\s+/)[1];
    if (second !== c.name) fail(label, `示例第二 token 不是命令名 ${c.name}: ${JSON.stringify(ex)}`);
  }
}

// ---- pinned ----
const pinned = Array.isArray(doc.pinned) ? doc.pinned : [];
if (!Array.isArray(doc.pinned)) fail("(顶层)", "pinned 不是数组");
{
  const seen = new Set();
  for (const p of pinned) {
    if (seen.has(p)) fail(`pinned:${p}`, "pinned 重复");
    seen.add(p);
    if (!findCmd(p)) fail(`pinned:${p}`, "pinned 在 slash 中按名/别名找不到");
  }
}

// ---- details ----
const details = doc.details && typeof doc.details === "object" ? doc.details : {};
if (!doc.details || typeof doc.details !== "object") fail("(顶层)", "details 不是对象");
for (const [key, d] of Object.entries(details)) {
  const cmd = byName.get(key);
  if (!cmd) { fail(`detail:${key}`, "details key 不在 slash 命令名中"); continue; }
  if (typeof d?.when !== "string" || d.when.trim() === "") fail(`/${key}`, "details.when 为空");
  for (const p of d?.params ?? []) {
    if (!String(cmd.args ?? "").includes(p.token))
      fail(`/${key}`, `params token ${JSON.stringify(p.token)} 不出现在 args ${JSON.stringify(cmd.args)} 中`);
  }
  for (const r of d?.related ?? []) {
    if (!findCmd(r) && !cliSet.has(r))
      fail(`/${key}`, `related ${JSON.stringify(r)} 无法解析到 slash 名/别名或 cli 名`);
  }
}

// ---- learningPaths / combos / advanced ----
const checkSteps = (items, labelOf) => {
  for (const item of items ?? []) {
    for (const s of item.steps ?? []) {
      const head = firstToken(s.cmd).replace(/^\/+/, "");
      if (!head || !findCmd(head))
        fail(`${labelOf(item)} step ${JSON.stringify(s.cmd)}`, "cmd 首 token（去 /）在 slash 中找不到");
    }
  }
};
checkSteps(doc.learningPaths, (p) => `learningPath:${p.id ?? "(无 id)"}`);
checkSteps(doc.combos, (p) => `combo:${p.id ?? "(无 id)"}`);
checkSteps(doc.advanced, (p) => `advanced:${p.id ?? "(无 id)"}`);

// ---- 输出 ----
if (problems.length) {
  console.error(`FAIL: ${target} 有 ${problems.length} 项问题:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`OK schema=1 ompVersion=${doc.ompVersion}`);
console.log(`OK slash: ${slashAll.length} 条（${slashGroups.length} 组），name 唯一、zh 非空、examples 1–3 且首 token 指向自身、args 与示例带参规则`);
console.log(`OK cli: ${cli.length} 条，按 JS sort 序且唯一，examples 以 omp 开头且第二 token 等于命令名`);
console.log(`OK pinned: ${pinned.length} 项，可解析且不重复`);
console.log(`OK details: ${Object.keys(details).length} 条，key 在 slash 中、params token 来自 args、related 可解析`);
console.log(`OK learningPaths: ${(doc.learningPaths ?? []).length} 条，步骤 cmd 首 token 可解析`);
console.log(`OK combos: ${(doc.combos ?? []).length} 条，步骤 cmd 首 token 可解析`);
console.log(`OK advanced: ${(doc.advanced ?? []).length} 条，步骤 cmd 首 token 可解析`);
console.log(`OK 校验全部通过: ${target}`);
