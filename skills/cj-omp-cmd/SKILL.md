---
name: cj-omp-cmd
description: 更新 omp 命令速查表文档 cheatsheet.json 并推送到 GitHub，无需改应用代码。触发场景：用户说「更新速查表 / 同步新版 omp / 加新命令 / 拉上游差异 / cheatsheet 有新版本 / 校验速查表」等；或需要导出当前静态速查数据（scripts/export-cheatsheet.mjs）、与上游 can1357/oh-my-pi 注册表对差异、跑完整性校验、提交推送 cheatsheet.json（有 .sig 时一并提交）。
---

# cj-omp-cmd — 更新 omp 速查表（cheatsheet.json）

速查表文档最终形态：仓库根 `cheatsheet.json` 存 GitHub 仓库 `cjcj5438/omp-resume`，应用启动时拉最新版。本 skill 只维护这份 JSON——**不改应用代码**（不改 `src/`、`package.json`、版本号、README）。

全流程五步：① 拉上游差异 → ② 按差异编辑 JSON → ③ 跑校验（不过不许推送）→ ④ git 提交并推送 → ⑤ 验证 raw URL 可达。校验脚本全过才算完成。

## 字段规则（编辑 cheatsheet.json 时照抄，不要加工改名）

顶层结构固定为：

```json
{"schema":1,"ompVersion":"19.7.0","generatedAt":"<ISO 时间>","slashGroups":[...],"details":{...},"cliCommands":[...],"pinned":[...],"learningPaths":[...],"combos":[...],"advanced":[...]}
```

- **斜杠命令**（`slashGroups[].commands[]`，与 `src/ompCommands.ts` 的 `OmpCommand` 一致）：`name`（不带 `/`）、`aliases[]`、`args`（无参为空字符串）、`zh`、`tag`、`examples[]`，新版本命令另加 `since:"<新版本>"`（如 `"19.8.0"`）。
- **终端子命令**（`cliCommands[]`，与 `OmpCliCommand` 一致）：`name`、`args`、`zh`、`tag`、`examples[]`、`since?`。整个列表必须按 JS 默认 `sort()` 序排列（现有代码即 `[...names].sort()`，下划线 `_` 的位置与 JS 默认序一致，不要用 locale 或字典序重排）。
- **详情**（`details`，与 `OmpCommandDetail` 一致）：key 为斜杠命令名（不带 `/`）；值含 `when`，可含 `cautions[]`、`params[]({token, zh})`、`related[]`。
- **pinned**：斜杠命令名数组，按名/别名解析、不得重复（应用置顶列表，如 `compact/plan/model/context/effort/resume/new/todo`）。
- **learningPaths**：`{id, title, goal, after?, steps[]({cmd, why, tryIt})}`。
- **combos**：`{id, title, when, steps[]({cmd, note})}`。
- **advanced**（照 `src/ompAdvanced.ts` 的 `OmpAdvanced`）：`{id, title, level, when, steps[]({cmd, note}), tip?}`。

必备与编写规则：

- 每条命令必备 `name/aliases/args/zh/tag/examples`（details 每条必备 `when`）。新命令一律补 `since` 为其首次出现的上游版本；既有命令不要编造 `since`。
- **examples 规则**：1–3 条；每条首 token 必须是 `/name` 或该命令某个别名（终端命令每条以 `omp ` 开头且第二 token 等于命令名）；`args` 非空的命令至少一条示例带真实参数，空格分隔的占位写 `<中文占位>`；`args` 为空的示例不得带参数。示例里不出现 `args` 里没有的 flag 或子命令。
- **中文讲解规则**：`zh` 写一句话中文，译自上游该命令的 `description`（斜杠见各 `builtin-*.ts` 的规格 `description`，终端见 `cli/command-help.ts` 对应帮助条目），只说这条命令做什么。
- `details.when`：1–2 句，写清「什么情况下该用它」，不要复述命令名。
- `details.cautions`：只写有上游依据的真实风险（丢内容、删会话、写盘、需重启等），没有依据就省略，不要编造。
- `details.params[].token`：必须逐字来自该命令 `args` 里出现过的 token（如 `session id`、`<message>`），再给中文 `zh`；`args` 为空的命令不要写 `params`。
- `details.related[]`：每项必须能解析到斜杠命令名/别名或终端命令名。
- 步骤引用（learningPaths 的 `cmd`/`tryIt`、combos/advanced 的 `cmd`）：`cmd` 首 token 去掉 `/` 后必须能在斜杠名/别名里找到；`tryIt` 首 token 必须等于 `/cmd`。
- 改完 `ompVersion` 必须与本次上游版本一致（共同步），`generatedAt` 刷新为当前 ISO 时间。

本地「扩展命令」组（`review`/`green`/`annotate`，随包发布、非上游内置）保留原样，不参与上游 diff，不要删。

## ① 拉上游最新版做差异

```bash
VER=19.8.0   # 换成目标上游版本
BASE="https://raw.githubusercontent.com/can1357/oh-my-pi/v${VER}/packages/coding-agent/src"
curl -fsSL "$BASE/slash-commands/builtin-registry.ts" -o /tmp/builtin-registry.ts
curl -fsSL "$BASE/cli-commands.ts"  -o /tmp/cli-commands.ts
curl -fsSL "$BASE/cli/command-help.ts" -o /tmp/command-help.ts
# registry 里 import 的每个 builtin-*.ts 都要下（文件名以 registry 的 import 列表为准）：
grep -oE 'from "\./builtin-[a-z-]+"' /tmp/builtin-registry.ts
for f in $(grep -oE '\./builtin-[a-z-]+' /tmp/builtin-registry.ts | sort -u); do
  curl -fsSL "$BASE/slash-commands/${f#./}.ts" -o "/tmp/${f#./}.ts"
done
```

提取规格 name 列表与本地 `cheatsheet.json` 对比（新增/删除/改名清单）：

- **斜杠**：只取每个 `builtin-*.ts` 顶层规格数组（`export const …SLASH_COMMANDS … = [`）里每个对象的 `name`；子命令、参数表里的内部 `name`（如采样参数表里的 `temperature/top_p/top_k`）不算命令名。由工厂函数生成的条目要一并计（v19.7.0 的 `speedToggle("fast"/"ultrafast", …)`）。也可以直接跑 `check-upstream.mjs`（见下），它已按此口径从 registry 的 import 动态发现文件、只取顶层规格名。
- **终端**：以 `cli-commands.ts` 的 `commands` 数组 `name` 为准（`command-help.ts` 的键是帮助文本键，`__complete`/`launch` 等不是一一对应，不要拿它当名单来源）。
- 本地：`cheatsheet.json` 的 `slashGroups`（扩展命令组单列、排除在删除清单外）与 `cliCommands` 的 name 集合。
- **改名**识别：上游删除 A、新增 B 且两者描述/参数高度对应时，先按「删除 A + 新增 B（`since` 标新版本）」处理，并在提交信息里注明疑似改名，不要闷头改名导致引用（pinned/details/组合步骤）悬空。改名落实后要同步修引用：pinned、details 的 key 与 `related`、learningPaths/combos/advanced 的步骤 `cmd`。

也可以一条命令完成差异（推荐，脚本口径与上文一致）：

```bash
node skills/cj-omp-cmd/scripts/check-upstream.mjs 19.8.0
```

预期输出样例（斜杠与终端分开列新增/删除）：

```
上游版本: 19.8.0（来源: 命令行参数 19.8.0）
本地 cheatsheet.json: /path/to/omp-resume/cheatsheet.json（ompVersion=19.7.0）
来源文件: builtin-registry.ts 的 import (9 个 builtin-*.ts) + cli-commands.ts

[斜杠] 上游 98 条，本地 96 条（扩展命令组另有 3 条不计入 diff: annotate, green, review）
  新增（上游有、本地无）: foo, bar
  删除（本地有、上游无）: 无
[终端] 上游 63 条，本地 63 条
  新增（上游有、本地无）: 无
  删除（本地有、上游无）: 无
```

无差异时结论行是 `结论: 无新增 / 无删除，与上游当前版本对齐。`。缺省版本（不传参）用本机 `omp --version`，输出会注明来源；网络/下载失败时明确报错并退出码 2。

## ② 按差异更新 cheatsheet.json

直接编辑仓库根 `cheatsheet.json`（2 空格缩进、UTF-8、末尾换行），按上文「字段规则」：新增补全字段并标 `since`，删除同步清理引用（pinned、details、related、三类步骤），改名按删除+新增处理并修引用。终端列表改完保持 JS `sort()` 序。

若数据变化来自应用内静态表而非上游 JSON 编辑，先用导出脚本把最新静态数据刷成 JSON（不要手抄）：

```bash
node scripts/export-cheatsheet.mjs
# 摘要示例: cheatsheet 导出完成: 斜杠 99 条（12 组）, 终端 63 条, ompVersion=19.7.0, generatedAt=2026-12-16T07:16:18.863Z, 输出: cheatsheet.json, 签名: 未签名（…）（幂等：generatedAt 每次刷新，其余内容不变）
# 必须显式指定私钥（--key <路径> 或环境变量 OMP_CHEATSHEET_SIGN_KEY）且本机有 minisign 时才签名（「已签名 -> cheatsheet.json.sig」）；缺省跳过，不隐式回退到 updater 私钥
```

## ③ 跑校验（不过不许推送）

```bash
node skills/cj-omp-cmd/scripts/validate-cheatsheet.mjs            # 缺省仓库根 cheatsheet.json
node skills/cj-omp-cmd/scripts/validate-cheatsheet.mjs <路径>      # 路径参数可覆盖（临时副本验证时用）
```

校验内容：`schema===1`、`ompVersion` 非空；斜杠 name 全局唯一非空、`zh` 非空、`aliases` 字符串数组、examples 1–3 条且首 token 为 `/name` 或其别名、args 非空至少一条示例带参、args 为空示例不得带参；终端名称按 JS 字符串序排序且唯一、examples 每条以 `omp ` 开头且第二 token 等于命令名；pinned 每项能在斜杠按名/别名找到且不重复；details 的 key 必须在斜杠名中、`params[].token` 必须出现在对应命令 `args` 中、`related` 每项必须能解析到斜杠名/别名或终端名；learningPaths/combos/advanced 每步 `cmd` 首 token（去 `/`）必须能在斜杠按名/别名找到。

通过时逐项 OK 摘要（退出码 0），预期输出样例：

```
OK schema=1 ompVersion=19.7.0
OK slash: 99 条（12 组），name 唯一、zh 非空、examples 1–3 且首 token 指向自身、args 与示例带参规则
OK cli: 63 条，按 JS sort 序且唯一，examples 以 omp 开头且第二 token 等于命令名
OK pinned: 8 项，可解析且不重复
OK details: 99 条，key 在 slash 中、params token 来自 args、related 可解析
OK learningPaths: 6 条，步骤 cmd 首 token 可解析
OK combos: 12 条，步骤 cmd 首 token 可解析
OK advanced: 8 条，步骤 cmd 首 token 可解析
OK 校验全部通过: /path/to/omp-resume/cheatsheet.json
```

失败时列出每条问题（命令名 + 原因）并退出码 1，必须改到全过才继续：

```
FAIL: /path/to/cheatsheet-broken.json 有 1 项问题:
  - /new: slash name 重复
```

## ④ git 提交并推送（cheatsheet.json + 可选 .sig 两文件提交）

签名为可选（对齐 `docs/CONTRACT.md` §27 消费侧：无签名走 HTTPS + 结构校验降级）。仅当显式指定私钥（`--key <路径>` 或环境变量 `OMP_CHEATSHEET_SIGN_KEY`）且本机有 `minisign` 时，导出脚本才生成 `cheatsheet.json.sig`；缺省跳过、不隐式回退到 updater 私钥（`~/.tauri/*.key` 是 Tauri 单行 Base64 封装，与 minisign 原生两行密钥不兼容；显式指定这类密钥时脚本会先安全解包到 0600 临时文件再签、签后删除）。`.sig` 存在时一并加入本次提交；不存在就只提交 `cheatsheet.json`，并在提交信息或备注写明「未签名」。

只提交仓库根的 `cheatsheet.json`（及存在时的 `cheatsheet.json.sig`），不要把应用代码/WIP 混入：

```bash
git add cheatsheet.json cheatsheet.json.sig   # .sig 不存在时 git 会报错，改用：git add cheatsheet.json
git commit -m "docs(cheatsheet): 更新到 omp 19.8.0"      # 版本号换成新 ompVersion；未签名时可追加（未签名）
git push
```

推送后验证 raw URL 可达：

```bash
curl -fsSL https://raw.githubusercontent.com/cjcj5438/omp-resume/main/cheatsheet.json | head
```

能打印出 `{"schema":1,…}` 开头即为可达。提交信息规范：`docs(cheatsheet): 更新到 omp x.y.z`（`x.y.z` 为新的 `ompVersion`）。

## ⑤ 验证功能完整

- `validate-cheatsheet.mjs` 全过（退出码 0）才算更新完成；校验不过不许推送。
- 推送后 `check-upstream.mjs <新版本>` 应输出无新增/无删除；raw URL 验证通过。
- 改坏验证留痕（可选）：改一份临时副本的重复命令名跑校验应失败退出码 1，验后删副本，不要弄坏仓库根正式文件。

## 脚本速查

| 脚本 | 用途 | 调用 |
|---|---|---|
| `scripts/export-cheatsheet.mjs`（仓库根，不在本 skill 内） | 把当前静态速查数据（`src/omp*.ts` 六模块）编译导出为仓库根 `cheatsheet.json`（可选生成 `.sig`） | `node scripts/export-cheatsheet.mjs [--key <私钥路径>]`，或环境变量 `OMP_CHEATSHEET_SIGN_KEY` |
| `skills/cj-omp-cmd/scripts/validate-cheatsheet.mjs` | 完整性校验（纯 Node 标准库） | `node skills/cj-omp-cmd/scripts/validate-cheatsheet.mjs [cheatsheet.json 路径]` |
| `skills/cj-omp-cmd/scripts/check-upstream.mjs` | 与上游注册表对名称差异（纯 Node 标准库 + curl） | `node skills/cj-omp-cmd/scripts/check-upstream.mjs [版本] [cheatsheet.json 路径]`（缺省版本用 `omp --version`，输出注明来源；网络失败退出码 2） |
