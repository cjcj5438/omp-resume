#!/usr/bin/env node
/**
 * 把当前静态速查数据导出为仓库根 cheatsheet.json。
 *
 * 原理（不新增任何依赖）：node_modules 里没有 esbuild，但有 typescript。
 * 把 7 个数据模块连同它们的相对 import 编译到临时目录（CommonJS），
 * 再用 createRequire require 进来读导出原样序列化。
 * details 的 PART_1~4 只用 `import type`（编译时擦除），ompCommandDetails
 * 运行时只 import 这四个文件，所以临时目录里能完整还原 OMP_COMMAND_DETAILS。
 * 其余模块的运行时 import（ompCommands 的 findOmpCommand、OMP_VERSION）一并编译。
 *
 * 幂等：重复运行输出内容不变，只有 generatedAt 每次刷新为当前时间。
 *
 * 签名（可选，对齐 docs/CONTRACT.md §27）：必须显式指定私钥（--key 参数或
 * 环境变量 OMP_CHEATSHEET_SIGN_KEY）；缺省跳过并提示「未签名」，绝不隐式
 * 回退到 updater 私钥（~/.tauri/*.key 是 Tauri 单行 Base64 封装，与 minisign
 * 原生两行密钥格式不兼容，直接传入必然失败）。
 * 仅当本机有 minisign 命令且私钥文件存在时才签名：原生两行密钥直接用；
 * Tauri 单行封装（整文件一个 Base64 token）先解包到 0600 临时文件再签、签后删除。
 *   minisign -S -s <key> -m cheatsheet.json -x cheatsheet.json.sig
 * 任一条件缺失则跳过并明确提示「未签名」，绝不伪造签名、绝不打印私钥内容。
 * 若私钥带口令，minisign 会在终端提示输入。
 */
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "cheatsheet.json");
const tscBin = join(root, "node_modules/typescript/bin/tsc");
const ENTRIES = [
  "src/ompCommands.ts",
  "src/ompCommandDetails.ts",
  "src/ompCliCommands.ts",
  "src/ompLearningPaths.ts",
  "src/ompCombos.ts",
  "src/ompAdvanced.ts",
];

const sigPath = `${outPath}.sig`;
function signCheatsheet(jsonPath) {
  const args = process.argv.slice(2);
  const keyIdx = args.findIndex((a) => a === "--key" || a.startsWith("--key="));
  const keyFromArg = keyIdx >= 0
    ? (args[keyIdx].startsWith("--key=") ? args[keyIdx].slice(6) : args[keyIdx + 1])
    : null;
  const keyPath = keyFromArg || process.env.OMP_CHEATSHEET_SIGN_KEY || null;
  if (!keyPath) return "未签名（未显式指定私钥：--key 或 OMP_CHEATSHEET_SIGN_KEY）";
  if (!existsSync(keyPath)) return "未签名（指定私钥不存在）";
  let hasMinisign = true;
  try { execFileSync("minisign", ["-v"], { encoding: "utf8", stdio: "pipe" }); }
  catch { hasMinisign = false; }
  if (!hasMinisign) return "未签名（本机无 minisign 命令）";
  // 原生两行密钥直接用；Tauri 单行封装（整文件一个 Base64 token）解包到 0600 临时文件，签后删除。
  let effectiveKey = keyPath;
  let tmpKeyDir = null;
  try {
    const raw = readFileSync(keyPath, "utf8").trim();
    if (!/\s/.test(raw) && /^[A-Za-z0-9+/=]+$/.test(raw)) {
      tmpKeyDir = mkdtempSync(join(tmpdir(), "cheatsheet-signkey-"));
      effectiveKey = join(tmpKeyDir, "key");
      writeFileSync(effectiveKey, Buffer.from(raw, "base64").toString("utf8"), { mode: 0o600 });
      chmodSync(effectiveKey, 0o600);
    }
    execFileSync("minisign", ["-S", "-s", effectiveKey, "-m", jsonPath, "-x", sigPath], { stdio: "inherit" });
    return `已签名 -> ${relative(root, sigPath) || sigPath}`;
  } catch (e) {
    return `未签名（签名失败：${e.message}）`;
  } finally {
    if (tmpKeyDir) rmSync(tmpKeyDir, { recursive: true, force: true });
  }
}

const tmp = mkdtempSync(join(tmpdir(), "cheatsheet-export-"));
try {
  execFileSync(
    process.execPath,
    [
      tscBin,
      ...ENTRIES.map((f) => join(root, f)),
      "--outDir", tmp,
      "--module", "commonjs",
      "--target", "ES2022",
      "--moduleResolution", "node",
      "--skipLibCheck",
      "--esModuleInterop",
      "--ignoreConfig",
      // TS 6.0 CLI：文件式调用需 --ignoreConfig 跳过仓库 tsconfig 的 noEmit；
      // moduleResolution node(=node10) 在 TS6 需 --ignoreDeprecations 6.0 才不报错。
      "--ignoreDeprecations", "6.0",
    ],
    { cwd: root, stdio: "inherit" },
  );

  // tsc 把 src/ 结构镜像到临时目录；从临时根向下找编译产物（按 tmp 的第一个子目录）。
  const findJs = (name) => {
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { const r = walk(p); if (r) return r; }
        else if (e.name === name) return p;
      }
      return null;
    };
    const hit = walk(tmp);
    if (!hit) throw new Error(`编译产物未找到: ${name}（tmp=${tmp}）`);
    return hit;
  };
  const load = (name) => createRequire(findJs(name))(findJs(name));

  const cmds = load("ompCommands.js");
  const details = load("ompCommandDetails.js");
  const cli = load("ompCliCommands.js");
  const learn = load("ompLearningPaths.js");
  const combos = load("ompCombos.js");
  const adv = load("ompAdvanced.js");

  const slashGroups = cmds.OMP_COMMANDS;
  const slashTotal = slashGroups.reduce((n, g) => n + g.commands.length, 0);
  const doc = {
    schema: 1,
    ompVersion: cmds.OMP_VERSION,
    generatedAt: new Date().toISOString(),
    slashGroups,
    details: details.OMP_COMMAND_DETAILS,
    cliCommands: cli.OMP_CLI_COMMANDS,
    pinned: cmds.OMP_PINNED_COMMANDS,
    learningPaths: learn.OMP_LEARNING_PATHS,
    combos: combos.OMP_COMBOS,
    advanced: adv.OMP_ADVANCED,
  };
  writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
  const sigStatus = signCheatsheet(outPath);
  console.log(
    `cheatsheet 导出完成: 斜杠 ${slashTotal} 条（${slashGroups.length} 组）, 终端 ${doc.cliCommands.length} 条, ompVersion=${doc.ompVersion}, generatedAt=${doc.generatedAt}, 输出: ${relative(root, outPath) || outPath}, 签名: ${sigStatus}（幂等：generatedAt 每次刷新，其余内容不变）`,
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
