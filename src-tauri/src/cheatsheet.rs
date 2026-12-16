//! 速查表远程数据（CONTRACT §27 / §4.82）：优先拉作者仓库根目录的
//! `cheatsheet.json` 最新版，拉不到依次用本地缓存、内置数据兜底。
//!
//! 网络只走系统 `curl`（前端 CSP 只允许 ipc，远程拉取必须在后端）；
//! 验签用系统 `minisign` 命令与 updater 同一公钥，本机无 minisign 时
//! 跳过验签直接用 HTTPS 结果并在 `note` 里标注 未验签。整个命令永不因
//! 网络问题报错（除不可恢复 IO 外），失败信息进返回的 `note` 字段。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::{json, Map, Value};

use crate::model::{AppResult, CheatSheetRemoteResult};

/// 远程速查表 JSON（作者仓库 main 分支根目录）。
pub const REMOTE_URL: &str =
    "https://raw.githubusercontent.com/cjcj5438/omp-resume/main/cheatsheet.json";
/// 远程速查表 minisign 签名（与 JSON 同路径，后缀 `.sig`）。
pub const REMOTE_SIG_URL: &str =
    "https://raw.githubusercontent.com/cjcj5438/omp-resume/main/cheatsheet.json.sig";
/// 本地缓存文件名（应用数据目录下，见 `meta::data_dir`）。
pub const CACHE_FILE_NAME: &str = "cheatsheet-cache.json";
/// 系统 curl 绝对路径。
const CURL_BIN: &str = "/usr/bin/curl";
/// updater 公钥原文（`tauri.conf.json` 的 `plugins.updater.pubkey` base64 解码后同一把 minisign 公钥）。
const UPDATER_PUBKEY: &str = "untrusted comment: minisign public key: DDCBFB2CE2AF54EC\nRWTsVK/iLPvL3aMeR57IT9jzliPaNlQ2iTmBz06q6PPdergOLm0hzI9m\n";

// ---------------------------------------------------------------------------
// 格式校验（防御式读取 serde_json::Value；失败返回中文原因，含条目名）
// ---------------------------------------------------------------------------

fn first_token(s: &str) -> Option<&str> {
    s.split_whitespace().next()
}

/// find 语义归一化：去掉前导 `/`、小写、trim。
fn norm_name(s: &str) -> String {
    s.trim().trim_start_matches('/').to_lowercase()
}

fn req_non_empty_str<'a>(obj: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    obj.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
}

/// 缺失 → 空数组；存在但不是字符串数组 → Err。
fn opt_str_arr(obj: &Map<String, Value>, key: &str, ctx: &str) -> Result<Vec<String>, String> {
    match obj.get(key) {
        None => Ok(Vec::new()),
        Some(Value::Array(items)) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                match item.as_str() {
                    Some(s) => out.push(s.to_owned()),
                    None => {
                        return Err(format!(
                            "速查表字段格式非法：{ctx} 的 {key} 必须是字符串数组"
                        ))
                    }
                }
            }
            Ok(out)
        }
        Some(_) => Err(format!(
            "速查表字段格式非法：{ctx} 的 {key} 必须是字符串数组"
        )),
    }
}

/// 必填字符串字段：缺失或非字符串都拒绝（与前端 `validateAndConvert` 同口径；
/// 空字符串本身允许，如无参数命令的 `args=""`）。
fn req_str_field(obj: &Map<String, Value>, key: &str, ctx: &str) -> Result<String, String> {
    match obj.get(key) {
        Some(Value::String(s)) => Ok(s.clone()),
        _ => Err(format!(
            "速查表字段格式非法：{ctx} 的 {key} 缺失或必须是字符串"
        )),
    }
}

/// 必填字符串数组字段：缺失或非字符串数组都拒绝（与前端 `isStrArr` 同口径；
/// 空数组本身是否允许由各条目自己的数量规则决定）。
fn req_str_arr(obj: &Map<String, Value>, key: &str, ctx: &str) -> Result<Vec<String>, String> {
    match obj.get(key) {
        Some(Value::Array(items)) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                match item.as_str() {
                    Some(s) => out.push(s.to_owned()),
                    None => {
                        return Err(format!(
                            "速查表字段格式非法：{ctx} 的 {key} 必须是字符串数组"
                        ))
                    }
                }
            }
            Ok(out)
        }
        _ => Err(format!(
            "速查表字段格式非法：{ctx} 的 {key} 缺失或必须是字符串数组"
        )),
    }
}

struct SlashEntry {
    norm: String,
    args: String,
}

/// 条目必填非空字符串字段（缺失/类型错/空字符串一律拒绝，原因含条目上下文）。
fn req_entry_str(
    obj: &Map<String, Value>,
    key: &str,
    label: &str,
    ctx: &str,
) -> Result<String, String> {
    req_non_empty_str(obj, key)
        .map(str::to_owned)
        .ok_or_else(|| format!("速查表{label}条目缺少必填字段 {key}：{ctx}"))
}

/// 可选字符串字段：存在时必须为字符串（内容可空）。
fn opt_entry_str(
    obj: &Map<String, Value>,
    key: &str,
    label: &str,
    ctx: &str,
) -> Result<(), String> {
    match obj.get(key) {
        None => Ok(()),
        Some(Value::String(_)) => Ok(()),
        Some(_) => Err(format!("速查表{label}条目字段 {key} 必须是字符串：{ctx}")),
    }
}

/// learningPaths/combos/advanced 共用骨架：条目必填字段按类型分别要求，
/// 每步 `steps[].cmd` 首 token 必须能 find 到；`step_text` 为步骤必填说明字段名
/// （learningPaths 为 `why`、combos/advanced 为 `note`）。
fn validate_steps(
    payload: &Map<String, Value>,
    field: &str,
    label: &str,
    find_set: &HashSet<String>,
    step_text: &str,
) -> Result<(), String> {
    let raw = match payload.get(field) {
        None => return Ok(()),
        Some(Value::Array(items)) => items,
        Some(_) => return Err(format!("速查表字段格式非法：{field} 必须是数组")),
    };
    for item in raw {
        let Some(obj) = item.as_object() else {
            return Err(format!("速查表{label}条目格式非法：必须是对象"));
        };
        let ctx = req_non_empty_str(obj, "id")
            .or_else(|| req_non_empty_str(obj, "title"))
            .unwrap_or("(无标题)")
            .to_owned();
        // ctx 先行占位时 id/title 本身可能缺失；必填校验失败原因同样带 ctx 与字段名，
        // 保证条目可定位（id 缺失时 ctx 退化为标题，再退化为「(无标题)」）。
        if field == "learningPaths" {
            let _ = req_entry_str(obj, "id", label, &ctx)?;
            let _ = req_entry_str(obj, "title", label, &ctx)?;
            let _ = req_entry_str(obj, "goal", label, &ctx)?;
        } else {
            let _ = req_entry_str(obj, "id", label, &ctx)?;
            let _ = req_entry_str(obj, "title", label, &ctx)?;
            let _ = req_entry_str(obj, "when", label, &ctx)?;
        }
        if field == "advanced" {
            opt_entry_str(obj, "level", label, &ctx)?;
            opt_entry_str(obj, "tip", label, &ctx)?;
        }
        let Some(Value::Array(steps)) = obj.get("steps") else {
            return Err(format!("速查表{label}条目缺少步骤：{ctx}"));
        };
        for step in steps {
            let Some(step_obj) = step.as_object() else {
                return Err(format!("速查表{label}步骤格式非法：{ctx}"));
            };
            let Some(cmd) = req_non_empty_str(step_obj, "cmd") else {
                return Err(format!("速查表{label}步骤缺少命令：{ctx}"));
            };
            if req_non_empty_str(step_obj, step_text).is_none() {
                return Err(format!(
                    "速查表{label}步骤缺少必填字段 {step_text}：{ctx} 的 {cmd}"
                ));
            }
            if field == "learningPaths" {
                opt_entry_str(step_obj, "tryIt", label, &ctx)?;
            }
            let head = first_token(cmd).unwrap_or("");
            if !find_set.contains(&norm_name(head)) {
                return Err(format!("速查表{label}步骤引用不存在的命令：{ctx} 的 {cmd}"));
            }
        }
    }
    Ok(())
}

/// 校验远程 payload（与前端 `src/cheatsheetRemote.ts` 同规则宽松版互为二次校验）。
/// 通过返回 `Ok(())`；失败返回中文原因（含条目名），调用方不写缓存。
pub fn validate_payload(v: &Value) -> Result<(), String> {
    let Some(top) = v.as_object() else {
        return Err("速查表顶层格式非法：必须是对象".into());
    };
    let schema_ok = top
        .get("schema")
        .and_then(|s| s.as_i64().or_else(|| s.as_u64().map(|n| n as i64)))
        .map(|n| n == 1)
        .unwrap_or(false);
    if !schema_ok {
        return Err("速查表 schema 不是 1".into());
    }
    if req_non_empty_str(top, "ompVersion").is_none() {
        return Err("速查表缺少 ompVersion".into());
    }
    if req_non_empty_str(top, "generatedAt").is_none() {
        return Err("速查表缺少 generatedAt".into());
    }

    // ---- slashGroups ----
    let Some(Value::Array(groups)) = top.get("slashGroups") else {
        return Err("速查表缺少 slashGroups 数组".into());
    };
    if groups.is_empty() {
        return Err("速查表 slashGroups 为空".into());
    }
    let mut entries: Vec<SlashEntry> = Vec::new();
    let mut name_set: HashSet<String> = HashSet::new();
    let mut find_set: HashSet<String> = HashSet::new();
    for group in groups {
        let Some(gobj) = group.as_object() else {
            return Err("速查表分组格式非法：必须是对象".into());
        };
        let gname = req_str_field(gobj, "group", "分组")?;
        let Some(Value::Array(commands)) = gobj.get("commands") else {
            return Err(format!("速查表分组缺少命令列表：{gname}"));
        };
        for cmd in commands {
            let Some(cobj) = cmd.as_object() else {
                return Err(format!("速查表命令格式非法：分组 {gname}"));
            };
            let Some(name) = req_non_empty_str(cobj, "name") else {
                return Err(format!("速查表命令缺少名称：分组 {gname}"));
            };
            let name = name.to_owned();
            if req_non_empty_str(cobj, "zh").is_none() {
                return Err(format!("速查表命令缺少中文说明：{name}"));
            }
            let aliases = req_str_arr(cobj, "aliases", &name)?;
            let args = req_str_field(cobj, "args", &name)?;
            let _ = req_str_field(cobj, "tag", &name)?;
            let examples = req_str_arr(cobj, "examples", &name)?;
            if examples.is_empty() || examples.len() > 3 {
                return Err(format!("速查表命令示例数量非法（须 1–3 条）：{name}"));
            }
            let mut allowed: HashSet<String> = HashSet::new();
            allowed.insert(format!("/{}", name.to_lowercase()));
            for a in &aliases {
                allowed.insert(format!("/{}", a.trim_start_matches('/').to_lowercase()));
            }
            for ex in &examples {
                let head = first_token(ex).unwrap_or("").to_lowercase();
                if !allowed.contains(&head) {
                    return Err(format!(
                        "速查表命令示例首 token 不符：{name} 的示例「{ex}」"
                    ));
                }
            }
            let norm = norm_name(&name);
            if !name_set.insert(norm.clone()) {
                return Err(format!("速查表命令名重复：{name}"));
            }
            find_set.insert(norm.clone());
            for a in &aliases {
                find_set.insert(norm_name(a));
            }
            entries.push(SlashEntry { norm, args });
        }
    }
    let _ = &entries;

    // ---- cliCommands ----
    let Some(Value::Array(clis)) = top.get("cliCommands") else {
        return Err("速查表缺少 cliCommands 数组".into());
    };
    let mut cli_names: HashSet<String> = HashSet::new();
    for cli in clis {
        let Some(obj) = cli.as_object() else {
            return Err("速查表终端子命令格式非法：必须是对象".into());
        };
        let Some(name) = req_non_empty_str(obj, "name") else {
            return Err("速查表终端子命令缺少名称".into());
        };
        let name = name.to_owned();
        let _ = req_str_field(obj, "args", &name)?;
        let _ = req_str_field(obj, "zh", &name)?;
        let _ = req_str_field(obj, "tag", &name)?;
        let examples = req_str_arr(obj, "examples", &name)?;
        if examples.is_empty() {
            return Err(format!("速查表终端子命令缺少示例：{name}"));
        }
        for ex in &examples {
            let mut toks = ex.split_whitespace();
            let first = toks.next().unwrap_or("");
            let second = toks.next().unwrap_or("");
            if first != "omp" || second != name {
                return Err(format!(
                    "速查表终端子命令示例格式不符（须以 omp {name} 开头）：{name} 的示例「{ex}」"
                ));
            }
        }
        if !cli_names.insert(name.to_lowercase()) {
            return Err(format!("速查表终端子命令名重复：{name}"));
        }
    }

    // ---- pinned ----
    let pinned = opt_str_arr(top, "pinned", "pinned")?;
    for name in &pinned {
        if !find_set.contains(&norm_name(name)) {
            return Err(format!("速查表常用名单悬空（找不到斜杠命令）：{name}"));
        }
    }

    // ---- details ----
    if let Some(raw) = top.get("details") {
        let Some(details) = raw.as_object() else {
            return Err("速查表 details 必须是对象".into());
        };
        // key 按命令名查找（归一化后比较），参数 token 必须出现在该命令 args 中。
        let by_norm: std::collections::HashMap<String, &SlashEntry> =
            entries.iter().map(|e| (e.norm.clone(), e)).collect();
        for (key, detail) in details {
            let Some(entry) = by_norm.get(&norm_name(key)) else {
                return Err(format!(
                    "速查表详解条目不存在（details key 无对应斜杠命令）：{key}"
                ));
            };
            let Some(dobj) = detail.as_object() else {
                return Err(format!("速查表详解条目格式非法：{key}"));
            };
            if dobj.contains_key("when") && dobj.get("when").and_then(Value::as_str).is_none() {
                return Err(format!(
                    "速查表详解字段格式非法：{key} 的 when 必须是字符串"
                ));
            }
            let _ = opt_str_arr(dobj, "cautions", key)?;
            let _ = opt_str_arr(dobj, "related", key)?;
            if let Some(Value::Array(params)) = dobj.get("params") {
                for param in params {
                    let Some(pobj) = param.as_object() else {
                        return Err(format!("速查表详解参数格式非法：{key}"));
                    };
                    let Some(token) = req_non_empty_str(pobj, "token") else {
                        return Err(format!("速查表详解参数缺少 token：{key}"));
                    };
                    if req_non_empty_str(pobj, "zh").is_none() {
                        return Err(format!("速查表详解参数缺少中文说明：{key} 的 {token}"));
                    }
                    if !entry.args.contains(token) {
                        return Err(format!("速查表详解参数不在命令参数中：{key} 的 {token}"));
                    }
                }
            } else if dobj.contains_key("params") {
                return Err(format!(
                    "速查表详解字段格式非法：{key} 的 params 必须是数组"
                ));
            }
        }
    }

    // ---- combos / advanced / learningPaths ----
    validate_steps(top, "combos", "组合用法", &find_set, "note")?;
    validate_steps(top, "advanced", "高阶用法", &find_set, "note")?;
    validate_steps(top, "learningPaths", "学习路径", &find_set, "why")?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 缓存文件（配置目录下 cheatsheet-cache.json；包装 {verified, payload}）
// ---------------------------------------------------------------------------

fn cache_path(data_dir: &Path) -> PathBuf {
    data_dir.join(CACHE_FILE_NAME)
}

/// 写缓存：同目录临时文件 + 原子 rename（复用 `util::PendingAtomic`）。
fn write_cache(data_dir: &Path, payload: &Value, verified: bool) -> Result<(), String> {
    let wrapper = json!({ "verified": verified, "payload": payload });
    let mut bytes =
        serde_json::to_vec_pretty(&wrapper).map_err(|e| format!("无法序列化速查表缓存：{e}"))?;
    bytes.push(b'\n');
    fs::create_dir_all(data_dir).map_err(|e| format!("无法创建速查表缓存目录：{e}"))?;
    let dest = cache_path(data_dir);
    let pending = crate::util::PendingAtomic::stage(&dest, &bytes, CACHE_FILE_NAME, None)
        .map_err(|(_, e)| format!("无法写入速查表缓存：{e}"))?;
    pending
        .commit(&dest)
        .map_err(|(_, e)| format!("无法原子替换速查表缓存：{e}"))
}

/// 读缓存：不存在 → `Ok(None)`；损坏/校验不过 → `Err(中文原因)`。
/// 兼容裸 payload 文件（无包装时整文件当 payload，verified=false）。
fn read_cache(data_dir: &Path) -> Result<Option<(Value, bool)>, String> {
    let path = cache_path(data_dir);
    let bytes = match fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("读取本地速查表缓存失败：{e}")),
    };
    let text =
        String::from_utf8(bytes).map_err(|e| format!("本地速查表缓存不是 UTF-8 文本：{e}"))?;
    let value: Value =
        serde_json::from_str(&text).map_err(|e| format!("本地速查表缓存格式非法：{e}"))?;
    let (payload, verified) = match value.as_object().and_then(|o| o.get("payload")) {
        Some(p) => {
            let verified = value
                .as_object()
                .and_then(|o| o.get("verified"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            (p.clone(), verified)
        }
        None => (value, false),
    };
    validate_payload(&payload).map_err(|r| format!("本地速查表缓存校验失败：{r}"))?;
    Ok(Some((payload, verified)))
}

// ---------------------------------------------------------------------------
// 远程拉取（curl）与验签（系统 minisign）
// ---------------------------------------------------------------------------

fn curl_get(url: &str) -> Result<Vec<u8>, String> {
    let output = Command::new(CURL_BIN)
        .args(["-fsSL", "--max-time", "15", url])
        .output()
        .map_err(|e| format!("无法运行 curl：{e}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if detail.is_empty() {
            format!(
                "curl 拉取失败（退出码 {}）：{url}",
                output.status.code().unwrap_or(-1)
            )
        } else {
            format!("curl 拉取失败：{detail}")
        });
    }
    if output.stdout.is_empty() {
        return Err(format!("curl 拉取结果为空：{url}"));
    }
    Ok(output.stdout)
}

fn find_minisign() -> Option<PathBuf> {
    for cand in [
        "/opt/homebrew/bin/minisign",
        "/usr/local/bin/minisign",
        "/usr/bin/minisign",
    ] {
        let p = PathBuf::from(cand);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let p = dir.join("minisign");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

enum VerifyOutcome {
    Verified,
    Failed(String),
    /// 本机没有 minisign 命令：跳过验签，用 HTTPS 结果，标注 unverified。
    Unavailable,
}

fn verify_minisign(json_bytes: &[u8], sig_bytes: &[u8]) -> VerifyOutcome {
    let Some(bin) = find_minisign() else {
        return VerifyOutcome::Unavailable;
    };
    let dir = match crate::util::mk_secure_tempdir("cheatsheet-verify") {
        Ok(d) => d,
        Err(e) => return VerifyOutcome::Failed(format!("无法创建验签临时目录：{e}")),
    };
    let outcome = (|| -> Result<(), String> {
        let pubkey = dir.join("pubkey.txt");
        let msg = dir.join("cheatsheet.json");
        let sig = dir.join("cheatsheet.json.sig");
        fs::write(&pubkey, UPDATER_PUBKEY).map_err(|e| format!("无法写入验签公钥文件：{e}"))?;
        fs::write(&msg, json_bytes).map_err(|e| format!("无法写入验签数据文件：{e}"))?;
        fs::write(&sig, sig_bytes).map_err(|e| format!("无法写入验签签名文件：{e}"))?;
        let output = Command::new(&bin)
            .args(["-V", "-p"])
            .arg(&pubkey)
            .arg("-m")
            .arg(&msg)
            .arg("-x")
            .arg(&sig)
            .output()
            .map_err(|e| format!("无法运行 minisign：{e}"))?;
        if output.status.success() {
            Ok(())
        } else {
            let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            Err(if detail.is_empty() {
                "minisign 验签未通过".into()
            } else {
                format!("minisign 验签未通过：{detail}")
            })
        }
    })();
    let _ = fs::remove_dir_all(&dir);
    match outcome {
        Ok(()) => VerifyOutcome::Verified,
        Err(r) => VerifyOutcome::Failed(r),
    }
}

/// 拉远程并校验/验签；成功返回 (payload, verified, note)。
/// 策略：有签名文件且 minisign 可用时验签失败绝不用（直接 Err）；
/// 无 minisign 或签名拉不到时用 HTTPS 结果并标注未验签。
fn fetch_remote() -> Result<(Value, bool, Option<String>), String> {
    let bytes = curl_get(REMOTE_URL)?;
    let text =
        String::from_utf8(bytes.clone()).map_err(|e| format!("远程速查表不是 UTF-8 文本：{e}"))?;
    let payload: Value =
        serde_json::from_str(&text).map_err(|e| format!("远程速查表 JSON 解析失败：{e}"))?;
    validate_payload(&payload).map_err(|r| format!("远程速查表校验失败：{r}"))?;

    let mut verified = false;
    let mut note: Option<String> = None;
    match curl_get(REMOTE_SIG_URL) {
        Ok(sig) if !sig.is_empty() => match verify_minisign(&bytes, &sig) {
            VerifyOutcome::Verified => verified = true,
            VerifyOutcome::Unavailable => {
                note = Some("未验签：本机无 minisign 命令，已使用 HTTPS 拉取结果".into());
            }
            VerifyOutcome::Failed(r) => return Err(format!("远程速查表验签失败，已拒绝使用：{r}")),
        },
        _ => {
            note = Some("未验签：签名文件不可用，已使用 HTTPS 拉取结果".into());
        }
    }
    Ok((payload, verified, note))
}

fn make_result(
    source: &str,
    verified: bool,
    payload: Option<Value>,
    note: Option<String>,
) -> CheatSheetRemoteResult {
    CheatSheetRemoteResult {
        source: source.to_owned(),
        verified,
        payload,
        note,
    }
}

/// 主逻辑（不依赖 Tauri，便于单测缓存路径）：
/// - `force_refresh=false`：缓存存在且合法直接返回 `cache`（纯缓存路径，不拉远程），否则拉远程；
/// - `force_refresh=true`：远程优先，失败回退缓存；
/// - 都不行返回 `builtin`（payload=null，前端用静态内置数据）。
///
/// App 每次启动首次进入速查表走 `force_refresh=true`（远程优先），否则缓存命中后
/// 用户永远看不到文档更新；`force=false` 仅保留为纯缓存语义。
///
/// 永不因网络问题报错；失败原因汇总进 `note`（中文）。
pub fn get_cheatsheet_remote_impl(data_dir: &Path, force_refresh: bool) -> CheatSheetRemoteResult {
    get_cheatsheet_remote_with(data_dir, force_refresh, fetch_remote)
}

/// 可注入 fetch 的主逻辑（测试用闭包钉死远程优先/回退链路，不引入新依赖）。
fn get_cheatsheet_remote_with(
    data_dir: &Path,
    force_refresh: bool,
    fetch: impl FnOnce() -> Result<(Value, bool, Option<String>), String>,
) -> CheatSheetRemoteResult {
    let mut notes: Vec<String> = Vec::new();

    if !force_refresh {
        match read_cache(data_dir) {
            Ok(Some((payload, verified))) => {
                return make_result("cache", verified, Some(payload), None)
            }
            Ok(None) => {}
            Err(r) => notes.push(r),
        }
    }

    match fetch() {
        Ok((payload, verified, fetch_note)) => {
            let mut note = fetch_note;
            if let Err(r) = write_cache(data_dir, &payload, verified) {
                note = Some(match note {
                    Some(n) => format!("{n}；缓存写入失败：{r}"),
                    None => format!("缓存写入失败：{r}"),
                });
            }
            return make_result("remote", verified, Some(payload), note);
        }
        Err(r) => notes.push(r),
    }

    if force_refresh {
        match read_cache(data_dir) {
            Ok(Some((payload, verified))) => {
                let note = format!("远程拉取失败，已使用本地缓存：{}", notes.join("；"));
                return make_result("cache", verified, Some(payload), Some(note));
            }
            Ok(None) => {}
            Err(r) => notes.push(r),
        }
    }

    let note = if notes.is_empty() {
        "远程速查表暂不可用，已使用内置数据".into()
    } else {
        format!("{}；已使用内置数据", notes.join("；"))
    };
    make_result("builtin", false, None, Some(note))
}

/// CONTRACT §4.82：速查表远程数据（永不因网络报错，除不可恢复 IO 外）。
#[tauri::command]
pub async fn get_cheatsheet_remote(force_refresh: bool) -> AppResult<CheatSheetRemoteResult> {
    crate::blocking(move || {
        Ok(match crate::meta::data_dir() {
            Ok(dir) => get_cheatsheet_remote_impl(&dir, force_refresh),
            Err(e) => make_result(
                "builtin",
                false,
                None,
                Some(format!("无法定位数据目录，已使用内置数据：{e}")),
            ),
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    /// 最小合法 payload（每条规则各覆盖一点）。
    fn valid_payload() -> Value {
        json!({
            "schema": 1,
            "ompVersion": "19.7.0",
            "generatedAt": "2026-01-01T00:00:00.000Z",
            "slashGroups": [
                { "group": "会话", "commands": [
                    { "name": "new", "aliases": ["n"], "args": "", "zh": "开始一个新会话", "tag": "会话", "examples": ["/new"] },
                    { "name": "compact", "aliases": [], "args": "<重点>", "zh": "压缩上下文", "tag": "上下文", "examples": ["/compact <重点>"] }
                ]}
            ],
            "details": {
                "compact": { "when": "上下文快满时", "params": [{ "token": "<重点>", "zh": "要保留的重点" }] }
            },
            "cliCommands": [
                { "name": "bench", "args": "", "zh": "跑分", "tag": "核心", "examples": ["omp bench"] }
            ],
            "pinned": ["new"],
            "learningPaths": [
                { "id": "p1", "title": "入门", "goal": "会用", "steps": [{ "cmd": "new", "why": "干净开局", "tryIt": "/new" }] }
            ],
            "combos": [
                { "id": "c1", "title": "开局", "when": "接任务时", "steps": [{ "cmd": "/new", "note": "先开新会话" }] }
            ],
            "advanced": []
        })
    }

    #[test]
    fn validate_accepts_minimal_payload() {
        validate_payload(&valid_payload()).unwrap();
    }

    #[test]
    fn validate_rejects_duplicate_slash_name() {
        let mut v = valid_payload();
        v["slashGroups"][0]["commands"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "name": "new", "aliases": [], "args": "", "zh": "重复名", "tag": "会话", "examples": ["/new"] }));
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("new"), "原因应含条目名：{err}");
        assert!(err.contains("重复"), "原因应说明重复：{err}");
    }

    #[test]
    fn validate_rejects_dangling_pinned() {
        let mut v = valid_payload();
        v["pinned"] = json!(["does-not-exist"]);
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("does-not-exist"), "原因应含悬空条目名：{err}");
    }

    #[test]
    fn validate_rejects_bad_slash_example() {
        let mut v = valid_payload();
        v["slashGroups"][0]["commands"][1]["examples"] = json!(["/other <重点>"]);
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("compact"), "原因应含条目名：{err}");
    }

    #[test]
    fn validate_rejects_bad_cli_example() {
        let mut v = valid_payload();
        v["cliCommands"][0]["examples"] = json!(["/bench"]);
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("bench"), "原因应含条目名：{err}");
    }

    #[test]
    fn validate_rejects_details_param_not_in_args() {
        let mut v = valid_payload();
        v["details"]["compact"]["params"] = json!([{ "token": "--force", "zh": "强行" }]);
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("compact"), "原因应含条目名：{err}");
    }

    #[test]
    fn validate_rejects_missing_required_fields() {
        // 必填字段缺失必须在写缓存前拒绝，否则前端二次校验会整体丢弃、坏缓存被反复命中。
        type Case<'a> = (&'a str, Box<dyn Fn(&mut Value)>, &'a str);
        let mut by_path: Vec<Case> = vec![
            (
                "aliases",
                Box::new(|v: &mut Value| {
                    v["slashGroups"][0]["commands"][0]
                        .as_object_mut()
                        .unwrap()
                        .remove("aliases");
                }),
                "new",
            ),
            (
                "args",
                Box::new(|v: &mut Value| {
                    v["slashGroups"][0]["commands"][0]
                        .as_object_mut()
                        .unwrap()
                        .remove("args");
                }),
                "new",
            ),
            (
                "tag",
                Box::new(|v: &mut Value| {
                    v["slashGroups"][0]["commands"][0]
                        .as_object_mut()
                        .unwrap()
                        .remove("tag");
                }),
                "new",
            ),
            (
                "group",
                Box::new(|v: &mut Value| {
                    v["slashGroups"][0].as_object_mut().unwrap().remove("group");
                }),
                "group",
            ),
            (
                "cli zh",
                Box::new(|v: &mut Value| {
                    v["cliCommands"][0].as_object_mut().unwrap().remove("zh");
                }),
                "bench",
            ),
            (
                "examples",
                Box::new(|v: &mut Value| {
                    v["slashGroups"][0]["commands"][0]
                        .as_object_mut()
                        .unwrap()
                        .remove("examples");
                }),
                "new",
            ),
        ];
        for (label, mutate, needle) in by_path.drain(..) {
            let mut v = valid_payload();
            mutate(&mut v);
            let err = validate_payload(&v).unwrap_err();
            assert!(
                err.contains(needle),
                "{label} 原因应含条目名（{needle}）：{err}"
            );
        }
    }

    #[test]
    fn validate_rejects_missing_step_entry_fields() {
        // 学习路径删 title、组合步骤删 note 必须在写缓存前拒绝（前端渲染会直接解引用）。
        let mut v = valid_payload();
        v["learningPaths"][0]
            .as_object_mut()
            .unwrap()
            .remove("title");
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("p1"), "原因应含条目 id：{err}");
        assert!(err.contains("title"), "原因应含字段名：{err}");

        let mut v = valid_payload();
        v["combos"][0]["steps"][0]
            .as_object_mut()
            .unwrap()
            .remove("note");
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("c1"), "原因应含条目 id：{err}");
        assert!(err.contains("note"), "原因应含字段名：{err}");
    }

    #[test]
    fn validate_rejects_dangling_combo_step() {
        let mut v = valid_payload();
        v["combos"][0]["steps"][0]["cmd"] = json!("/nope");
        let err = validate_payload(&v).unwrap_err();
        assert!(err.contains("/nope"), "原因应含条目命令：{err}");
    }

    #[test]
    fn cache_roundtrip_preserves_verified_and_payload() {
        let dir = tempdir().unwrap();
        let payload = valid_payload();
        write_cache(dir.path(), &payload, true).unwrap();
        let (cached, verified) = read_cache(dir.path()).unwrap().unwrap();
        assert!(verified);
        assert_eq!(cached, payload);
    }

    #[test]
    fn force_false_hits_cache_without_network() {
        let dir = tempdir().unwrap();
        write_cache(dir.path(), &valid_payload(), false).unwrap();
        let result = get_cheatsheet_remote_impl(dir.path(), false);
        assert_eq!(result.source, "cache");
        assert!(!result.verified);
        assert!(result.payload.is_some());
        assert!(result.note.is_none());
    }

    fn payload_with_version(version: &str) -> Value {
        let mut p = valid_payload();
        p["ompVersion"] = json!(version);
        p
    }

    #[test]
    fn force_true_remote_first_overwrites_stale_cache() {
        let dir = tempdir().unwrap();
        write_cache(dir.path(), &payload_with_version("19.6.0"), false).unwrap();
        let new_payload = payload_with_version("19.7.0");
        let result =
            get_cheatsheet_remote_with(dir.path(), true, || Ok((new_payload.clone(), false, None)));
        assert_eq!(result.source, "remote");
        assert_eq!(
            result.payload.as_ref().unwrap()["ompVersion"],
            json!("19.7.0")
        );
        let (cached, _) = read_cache(dir.path()).unwrap().unwrap();
        assert_eq!(
            cached["ompVersion"],
            json!("19.7.0"),
            "缓存应被原子覆盖为新版"
        );
    }

    #[test]
    fn force_true_fetch_failure_falls_back_to_cache() {
        let dir = tempdir().unwrap();
        write_cache(dir.path(), &payload_with_version("19.6.0"), false).unwrap();
        let result = get_cheatsheet_remote_with(dir.path(), true, || {
            Err("curl 拉取失败：网络不可达".to_string())
        });
        assert_eq!(result.source, "cache");
        assert_eq!(
            result.payload.as_ref().unwrap()["ompVersion"],
            json!("19.6.0")
        );
        let note = result.note.expect("回退缓存应带说明");
        assert!(note.contains("远程拉取失败"), "note 应说明远程失败：{note}");
    }

    #[test]
    fn force_true_no_cache_fetch_failure_is_builtin() {
        let dir = tempdir().unwrap();
        let result = get_cheatsheet_remote_with(dir.path(), true, || {
            Err("curl 拉取失败：网络不可达".to_string())
        });
        assert_eq!(result.source, "builtin");
        assert!(result.payload.is_none());
    }

    #[test]
    fn force_false_cache_hit_never_calls_fetch() {
        let dir = tempdir().unwrap();
        write_cache(dir.path(), &payload_with_version("19.6.0"), false).unwrap();
        let called = std::cell::Cell::new(false);
        let result = get_cheatsheet_remote_with(dir.path(), false, || {
            called.set(true);
            Ok((payload_with_version("19.7.0"), false, None))
        });
        assert_eq!(result.source, "cache");
        assert_eq!(
            result.payload.as_ref().unwrap()["ompVersion"],
            json!("19.6.0")
        );
        assert!(!called.get(), "force=false 命中缓存时不得调用 fetch");
    }

    #[test]
    fn corrupt_cache_is_an_error_not_a_payload() {
        let dir = tempdir().unwrap();
        fs::write(cache_path(dir.path()), "这不是 JSON").unwrap();
        let err = read_cache(dir.path()).unwrap_err();
        assert!(err.contains("缓存"), "原因应说明缓存问题：{err}");
    }
}
