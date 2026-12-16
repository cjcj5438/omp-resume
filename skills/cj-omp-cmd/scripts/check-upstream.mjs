#!/usr/bin/env node
/**
 * 与上游 oh-my-pi 注册表做名称差异（纯 Node 标准库 + curl）。
 * 用法: node skills/cj-omp-cmd/scripts/check-upstream.mjs [上游版本] [cheatsheet.json 路径]
 *   版本缺省时用本机 `omp --version`（输出会注明来源）；带 `v` 前缀亦可（如 v19.8.0）。
 * 斜杠：从 builtin-registry.ts 的 import 列表动态发现 builtin-*.ts，
 *   只取顶层规格数组里的 name（工厂调用 speedToggle("fast"/"ultrafast") 单独处理），
 *   不被子命令/参数子表里的内部 name 污染。
 * 终端：以 cli-commands.ts 的 commands 数组 name 为准（command-help.ts 的键是帮助文本键，
 *   __complete/launch 等不是一一对应键名，故只作交叉参考、不作名单来源）。
 * 与仓库根 cheatsheet.json 对比，打印新增/删除（斜杠与终端分开）。
 * 本地「扩展命令」组（review/green/annotate，随包扩展非上游内置）不算多出，不列为删除。
 * 网络/下载失败退出码 2。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..", "..", "..");
const TAG_RE = /^v?\d+\.\d+\.\d+(?:[-+].*)?$/;

let versionArg = process.argv[2] ?? "";
let cheatsheetPath = process.argv[3] ?? "";
if (versionArg && !TAG_RE.test(versionArg)) { // 第一个参数是路径时顺延
  cheatsheetPath = versionArg;
  versionArg = "";
}
let versionSource;
if (versionArg) {
  versionSource = `命令行参数 ${versionArg.replace(/^v/, "")}`;
} else {
  try {
    const out = execFileSync("omp", ["--version"], { encoding: "utf8" }).trim();
    const m = out.match(/(\d+\.\d+\.\d+[^/\s]*)/);
    if (!m) throw new Error("无法从 omp --version 解析版本");
    versionArg = m[1];
    versionSource = `本机 \`omp --version\` = ${out}`;
  } catch (e) {
    console.error(`ERROR: 未给版本且无法运行 omp --version 取本机版本: ${e.message}\n用法: node check-upstream.mjs <version>`);
    process.exit(2);
  }
}
const version = versionArg.replace(/^v/, "");
const tag = `v${version}`;
const base = `https://raw.githubusercontent.com/can1357/oh-my-pi/${tag}/packages/coding-agent/src`;
const target = cheatsheetPath ? resolve(cheatsheetPath) : join(repoRoot, "cheatsheet.json");

const curl = (url) => {
  try {
    return execFileSync("curl", ["-fsSL", url], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    console.error(`ERROR: 下载失败 ${url}\n${e.message}\n请检查网络与 tag ${tag} 是否存在（上游标签应为 ${tag}）。`);
    process.exit(2);
  }
};

// ---- 斜杠：从 registry 的 import 发现 builtin-*.ts，只取规格数组顶层 name ----
const registry = curl(`${base}/slash-commands/builtin-registry.ts`);
const builtinFiles = [...registry.matchAll(/from\s+"(\.\/builtin-[a-z-]+)"/g)].map((m) => `${m[1]}.ts`);
if (!builtinFiles.length) {
  console.error("ERROR: builtin-registry.ts 里没找到 ./builtin-* import，无法确定斜杠来源文件。");
  process.exit(2);
}

function stripStringsAndComments(line) {
  return line
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, "``")
    .replace(/\/\/.*$/, "");
}

/** 只收规格数组顶层条目的 name；嵌套对象（子命令、SAMPLING_PARAMETERS 等）的 name 不收。 */
function topLevelSpecNames(text) {
  const lines = text.split("\n");
  const names = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^export const \w*SLASH_COMMANDS\b/.test(lines[i]) || !lines[i].includes("= [")) continue;
    let bracket = 1, obj = 0;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      const stripped = stripStringsAndComments(line);
      const m = line.match(/^\s*name:\s*"([^"]+)"/);
      if (m && bracket === 1 && obj === 1) names.push(m[1]);
      const f = line.match(/^\t([A-Za-z_]\w*)\("([^"]+)"\s*,/);
      if (f && bracket === 1 && obj === 0 && f[1] === "speedToggle") names.push(f[2]);
      for (const ch of stripped) {
        if (ch === "[") bracket++;
        else if (ch === "]") bracket--;
        else if (ch === "{") obj++;
        else if (ch === "}") obj--;
      }
      if (bracket === 0) break;
    }
    break;
  }
  return names;
}

const upstreamSlash = new Set();
for (const f of [...new Set(builtinFiles)]) {
  for (const n of topLevelSpecNames(curl(`${base}/slash-commands/${f}`))) upstreamSlash.add(n);
}

// ---- 终端：cli-commands.ts commands 数组的 name ----
function cliCommandNames(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^export const commands\b/.test(l) && l.includes("= ["));
  if (start < 0) throw new Error("cli-commands.ts 找不到 export const commands");
  let bracket = 1, obj = 0;
  const names = [];
  for (let j = start + 1; j < lines.length; j++) {
    const line = lines[j];
    const stripped = stripStringsAndComments(line);
    const m = line.match(/^\s*name:\s*"([^"]+)"/);
    if (m && bracket === 1 && obj === 1) names.push(m[1]);
    for (const ch of stripped) {
      if (ch === "[") bracket++;
      else if (ch === "]") bracket--;
      else if (ch === "{") obj++;
      else if (ch === "}") obj--;
    }
    if (bracket === 0) break;
  }
  return names;
}
const upstreamCli = new Set(cliCommandNames(curl(`${base}/cli-commands.ts`)));

// ---- 本地 ----
let doc;
try {
  doc = JSON.parse(readFileSync(target, "utf8"));
} catch (e) {
  console.error(`ERROR: 无法读取本地 ${target}: ${e.message}`);
  process.exit(2);
}
const EXT_GROUP = "扩展命令";
const localSlash = new Set();
const extSlash = new Set();
for (const g of doc.slashGroups ?? []) {
  for (const c of g.commands ?? []) (g.group === EXT_GROUP ? extSlash : localSlash).add(c.name);
}
const localCli = new Set((doc.cliCommands ?? []).map((c) => c.name));
const sorted = (a) => [...a].sort();
const diff = (up, local) => ({
  added: sorted([...up].filter((n) => !local.has(n))),
  removed: sorted([...local].filter((n) => !up.has(n))),
});
const s = diff(upstreamSlash, localSlash);
const c = diff(upstreamCli, localCli);

console.log(`上游版本: ${version}（来源: ${versionSource}）`);
console.log(`本地 cheatsheet.json: ${target}（ompVersion=${doc.ompVersion ?? "?"}）`);
console.log(`来源文件: builtin-registry.ts 的 import (${builtinFiles.length} 个 builtin-*.ts) + cli-commands.ts`);
console.log("");
console.log(`[斜杠] 上游 ${upstreamSlash.size} 条，本地 ${localSlash.size} 条（扩展命令组另有 ${extSlash.size} 条不计入 diff: ${sorted(extSlash).join(", ") || "无"}）`);
console.log(`  新增（上游有、本地无）: ${s.added.length ? s.added.join(", ") : "无"}`);
console.log(`  删除（本地有、上游无）: ${s.removed.length ? s.removed.join(", ") : "无"}`);
console.log(`[终端] 上游 ${upstreamCli.size} 条，本地 ${localCli.size} 条`);
console.log(`  新增（上游有、本地无）: ${c.added.length ? c.added.join(", ") : "无"}`);
console.log(`  删除（本地有、上游无）: ${c.removed.length ? c.removed.join(", ") : "无"}`);
if (!s.added.length && !s.removed.length && !c.added.length && !c.removed.length)
  console.log("结论: 无新增 / 无删除，与上游当前版本对齐。");
