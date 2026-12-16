//! Tauri 应用入口。
//!
//! 后端模块布局：
//! - `config`：配置解析 + 会话路径校验
//! - `lock`（顶层）：flock 占用探测
//! - `sessions`：扫描 / 解析 / 列表 / 会话内容 / 树
//! - `ops`：删除 / 分支标记 / iTerm 打开（另一 worker）
//!
//! 每个新命令必须同时注册到下面 `generate_handler!` 列表中，
//! 并在 `docs/CONTRACT.md`、`model.rs`、`src/types.ts`、`src/api.ts`
//! 四处保持一致（见 CONTRACT.md「一致性规则」）。

/// 全局共享的数据模型：命令参数、返回值与错误类型。
pub mod model;

/// 模型测速/稳定性探测（见 CONTRACT §20）。
pub mod model_bench;

/// 清理候选（只读扫描；删除仍走 `delete_sessions`，见 CONTRACT §14）。
pub mod cheatsheet;
pub mod cleanup;
pub mod config;
pub mod history;
pub mod lock;
pub mod mcp_config;
/// 记忆库（Mnemopi bank）浏览与维护（见 CONTRACT §18）。
pub mod memory;
/// macOS 菜单栏：运行中 omp 会话的只读检测 + 聚焦（见 CONTRACT §17）。
pub mod menubar;
pub mod meta;
/// 模型「模式」：omp `modelPresets` 的整套模型配置快照与切换。
pub mod model_presets;
/// 模型规格编辑（models.yml 行级编辑 + 沙箱校验，见 CONTRACT §21）。
pub mod model_specs;
pub mod occupant;
pub mod omp_cli;
/// 共享的假 omp 测试替身（仅测试编译）。
#[cfg(test)]
pub(crate) mod omp_fake;
pub mod omp_models;
pub mod omp_plugins;
/// OPS 纯原语：删除 / iTerm / 分支标记（命令装配见 `ops::commands`）。
pub mod ops;
pub mod sessions;
/// Agent 舞台：会话内主会话/子代理/worker 的可视化状态（见 CONTRACT §23）。
pub mod stage;
/// Superagent 守护进程托管、IPC 命令与代理（见计划 §8）。
pub mod superagent;
pub mod usage;
pub mod util;

use crate::model::{AppError, ErrorCode};
use tauri::Manager;

/// 取 `--sessions-dir <path>` 启动参数（无则 None，走环境/默认）。
fn sessions_dir_arg() -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == "--sessions-dir" {
            return args.next();
        }
        if let Some(p) = a.strip_prefix("--sessions-dir=") {
            return Some(p.to_string());
        }
    }
    None
}

fn io_join_error(e: impl std::fmt::Display) -> AppError {
    AppError::new(ErrorCode::Io, format!("后台任务失败：{e}"))
}

/// spawn_blocking 统一入口；Join 失败 → io_join_error（Io，「后台任务失败：{e}」）。
pub(crate) async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, model::AppError> + Send + 'static,
) -> Result<T, model::AppError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(io_join_error)?
}

/// CONTRACT §4.2：会话列表（阻塞 IO 在后台线程）。
#[tauri::command]
async fn list_sessions(
    cfg: tauri::State<'_, config::Config>,
) -> Result<model::ListSessionsResult, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || sessions::list::list_sessions(&cfg)).await
}

/// CONTRACT §4.3：只读会话预览。
#[tauri::command]
async fn get_conversation(
    cfg: tauri::State<'_, config::Config>,
    path: String,
    node_id: Option<String>,
) -> Result<model::Conversation, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        let valid = config::validate_session_path(&cfg, &path)?;
        sessions::conversation::get_conversation(&valid, node_id.as_deref())
    })
    .await
}

/// CONTRACT §4.4：树数据。
#[tauri::command]
async fn get_tree(
    cfg: tauri::State<'_, config::Config>,
    path: String,
) -> Result<model::TreeData, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        let valid = config::validate_session_path(&cfg, &path)?;
        sessions::tree::get_tree(&valid)
    })
    .await
}

/// CONTRACT §4.5：占用探测。
#[tauri::command]
async fn check_session(
    cfg: tauri::State<'_, config::Config>,
    path: String,
) -> Result<model::CheckSessionResult, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        let valid = config::validate_session_path(&cfg, &path)?;
        sessions::check_session(&valid, &cfg)
    })
    .await
}

/// CONTRACT §4.6：批量删除（逐路径独立结果，阻塞 IO 在后台线程）。
#[tauri::command]
async fn delete_sessions(
    cfg: tauri::State<'_, config::Config>,
    paths: Vec<String>,
) -> Result<Vec<model::DeleteResult>, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || Ok::<_, model::AppError>(ops::commands::delete_sessions_impl(&cfg, &paths)))
        .await
}

/// CONTRACT §14：只读清理候选（阻塞 IO 在后台线程；不删除任何文件）。
#[tauri::command]
async fn list_cleanup_candidates(
    cfg: tauri::State<'_, config::Config>,
    older_than_days: u32,
    top_n: u32,
) -> Result<Vec<model::CleanupCandidate>, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        cleanup::list_candidates(&cfg, std::time::SystemTime::now(), older_than_days, top_n)
    })
    .await
}

/// CONTRACT §4.7：从树节点续聊（追加 marker 行）。
#[tauri::command]
async fn append_branch_marker(
    cfg: tauri::State<'_, config::Config>,
    path: String,
    node_id: String,
) -> Result<model::AppendBranchMarkerResult, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || ops::commands::append_branch_marker_impl(&cfg, &path, &node_id)).await
}

/// CONTRACT §4.8：在 iTerm 开新 tab 续聊。
#[tauri::command]
async fn open_in_iterm(
    cfg: tauri::State<'_, config::Config>,
    path: String,
) -> Result<(), model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || ops::commands::open_in_iterm_impl(&cfg, &path, &ops::iterm::open_tab_tracked))
        .await
}

/// 聚焦占用会话的 iTerm 标签（在用恢复确认框用；只 activate+select）。
#[tauri::command]
async fn focus_iterm_tab(
    cfg: tauri::State<'_, config::Config>,
    path: String,
) -> Result<(), model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        ops::commands::focus_iterm_tab_impl(&cfg, &path, &menubar::iterm::SystemRunner)
    })
    .await
}

/// 在 iTerm 新开 omp 会话（`cd '<cwd>' && omp [--model '<model>']`，不带 prompt）。
#[tauri::command]
async fn new_session_in_iterm(cwd: String, model: Option<String>) -> Result<(), model::AppError> {
    blocking(move || {
        ops::commands::new_session_in_iterm_impl(&cwd, model.as_deref(), &ops::iterm::open_tab)
    })
    .await
}

/// 写系统剪贴板（WebView 的 `navigator.clipboard` 在菜单动作丢失用户激活后会拒绝，
/// 续聊命令这类「先 await 再复制」的路径必须走原生）。
///
/// 只接受文本，通过 `/usr/bin/pbcopy` 的 stdin 写入，不拼 shell 命令。
#[tauri::command]
async fn copy_text(text: String) -> Result<(), model::AppError> {
    blocking(move || {
        use std::io::Write;
        let mut child = std::process::Command::new("/usr/bin/pbcopy")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .spawn()
            .map_err(|e| model::AppError::new(ErrorCode::Io, format!("无法启动 pbcopy：{e}")))?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| model::AppError::new(ErrorCode::Io, "无法写入剪贴板：管道不可用"))?;
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| model::AppError::new(ErrorCode::Io, format!("无法写入剪贴板：{e}")))?;
        drop(stdin);
        let status = child
            .wait()
            .map_err(|e| model::AppError::new(ErrorCode::Io, format!("剪贴板进程失败：{e}")))?;
        if !status.success() {
            return Err(model::AppError::new(
                ErrorCode::Io,
                "无法写入剪贴板：pbcopy 返回错误",
            ));
        }
        Ok(())
    })
    .await
}

/// 生成续聊命令（右键菜单「复制 ▸ 续聊命令」），不做占用探测。
#[tauri::command]
async fn resume_command_for(
    cfg: tauri::State<'_, config::Config>,
    path: String,
) -> Result<String, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || ops::commands::resume_command_impl(&cfg, &path)).await
}

/// 在 Finder 中显示会话文件。
#[tauri::command]
async fn reveal_session_file(
    cfg: tauri::State<'_, config::Config>,
    path: String,
) -> Result<(), model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        ops::commands::reveal_session_file_impl(&cfg, &path, &menubar::iterm::SystemRunner)
    })
    .await
}

/// 通用「在 Finder 中显示文件」（§4.72）。
#[tauri::command]
async fn reveal_file(path: String) -> Result<(), model::AppError> {
    blocking(move || ops::commands::reveal_file_impl(&path, &menubar::iterm::SystemRunner)).await
}

/// 在 Finder 中打开项目目录。
#[tauri::command]
async fn open_project_dir(cwd: String) -> Result<(), model::AppError> {
    blocking(move || ops::commands::open_project_dir_impl(&cwd, &menubar::iterm::SystemRunner))
        .await
}

/// 原生选择项目目录；用户取消返回 null。
#[tauri::command]
async fn choose_directory() -> Result<Option<String>, model::AppError> {
    blocking(ops::picker::choose_directory).await
}

/// CONTRACT §13.1：会话最新 recap（只读；库缺失或失败静默为 null）。
#[tauri::command]
async fn get_session_recap(session_id: String) -> Result<Option<String>, model::AppError> {
    blocking(move || {
        Ok::<_, model::AppError>(history::session_recap(
            &history::resolve_db_path(),
            &session_id,
        ))
    })
    .await
}

/// CONTRACT §13.2：提示词历史搜索（只读；库缺失或失败静默为空列表）。
#[tauri::command]
async fn search_prompt_history(
    query: Option<String>,
) -> Result<Vec<model::PromptHistoryEntry>, model::AppError> {
    blocking(move || {
        Ok::<_, model::AppError>(history::search_prompts(
            &history::resolve_db_path(),
            query.as_deref(),
            history::DEFAULT_SEARCH_LIMIT,
        ))
    })
    .await
}

/// CONTRACT §4.9：本地 omp 版本，不占写操作门禁。
#[tauri::command]
async fn omp_version() -> Result<model::OmpVersion, AppError> {
    blocking(|| omp_cli::omp_version_impl(omp_cli::resolve_omp().as_deref())).await
}

/// CONTRACT §4.68：应用关键路径（只读展示）。
#[tauri::command]
async fn get_app_paths(
    cfg: tauri::State<'_, config::Config>,
) -> Result<model::AppPaths, model::AppError> {
    let cfg = cfg.inner().clone();
    blocking(move || {
        Ok(model::AppPaths {
            sessions_dir: cfg.sessions_dir.to_string_lossy().to_string(),
            owners_dir: cfg.owners_dir.to_string_lossy().to_string(),
            history_db: history::resolve_db_path().to_string_lossy().to_string(),
            memory_dir: memory::resolve_bank_root().to_string_lossy().to_string(),
            data_dir: meta::data_dir()
                .ok()
                .map(|p| p.to_string_lossy().to_string()),
            omp_bin: omp_cli::resolve_omp().map(|p| p.to_string_lossy().to_string()),
        })
    })
    .await
}

/// CONTRACT §4.10：只检查 omp 更新，不安装。
#[tauri::command]
async fn omp_update_check() -> Result<model::OmpUpdateCheck, AppError> {
    blocking(|| omp_cli::omp_update_check_impl(omp_cli::resolve_omp().as_deref())).await
}
/// CONTRACT §4.11：持有全局门禁，逐行推送实际更新日志。
#[tauri::command]
async fn omp_update_run(
    app: tauri::AppHandle,
    on_line: tauri::ipc::Channel<String>,
) -> Result<model::OmpUpdateResult, AppError> {
    blocking(move || {
        use tauri::Manager;
        let busy = app.state::<omp_cli::OmpBusy>();
        // 门禁留在阻塞任务内，调用方离开也不会提前释放。
        let _guard = busy.try_acquire()?;
        let bin = omp_cli::resolve_omp().ok_or_else(omp_cli::omp_not_found)?;
        omp_cli::omp_update_run_impl(&bin, omp_cli::UPDATE_TIMEOUT, &mut |line| {
            let _ = on_line.send(line.to_owned());
        })
    })
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cfg = config::resolve(sessions_dir_arg());
    let poll_cfg = cfg.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // 自动更新：updater 负责检查/下载/安装，process 负责安装后重启。
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .manage(cfg)
        .manage(omp_cli::OmpBusy::default())
        .manage(mcp_config::McpWriteState::default())
        .manage(std::sync::Arc::new(usage::UsageCache::default()))
        .manage(std::sync::Arc::new(stage::StageCache::default()))
        .setup(move |app| {
            // 菜单栏：设置 → 托盘 → 通知点击 → 轮询线程（CONTRACT §17）。
            let data_dir =
                meta::data_dir().unwrap_or_else(|_| std::env::temp_dir().join("omp-resume"));
            let settings = menubar::settings::load(&data_dir);
            app.manage(menubar::tray::Shared::new(
                data_dir.clone(),
                settings.clone(),
            ));
            // Superagent：先 manage 再拉起——命令层 `State<Supervisor>` 在
            // setup 返回后即可解析；start 只做 fork+exec（就绪探测在后台
            // 线程），不阻塞应用启动。
            let supervisor =
                superagent::supervisor::Supervisor::new(app.handle().clone(), data_dir);
            app.manage(supervisor);
            if let Some(supervisor) = app.try_state::<superagent::supervisor::Supervisor>() {
                supervisor.start_if_enabled();
            }
            let initial = menubar::menu::build_model(Vec::new(), &settings);
            // 托盘图标必须显式创建：没有状态项时应用退到 Accessory 后没有任何入口。
            // 句柄不必长期持有——`build` 已把图标注册进资源表（`tray_by_id` 可取回）。
            let _tray = menubar::tray::create_tray(app, &initial)?;
            menubar::tray::register_click_handler(app.handle())?;
            menubar::tray::apply_badge(app.handle(), &initial);
            #[cfg(target_os = "macos")]
            menubar::dock::install(app.handle());
            if let Some(shared) = app.try_state::<menubar::tray::Shared>() {
                if let Ok(mut guard) = shared.last_menu.lock() {
                    *guard = Some(initial);
                }
            }
            menubar::tray::spawn_poller(
                app.handle().clone(),
                poll_cfg.owners_dir.clone(),
                poll_cfg.sessions_dir.clone(),
            );
            menubar::tray::spawn_modes_refresher(app.handle().clone());
            menubar::tray::spawn_extras_refresher(app.handle().clone());
            Ok(())
        })
        .on_menu_event(menubar::tray::handle_menu_event)
        .on_window_event(|window, event| {
            // 面板窗口：关闭请求只隐藏；失焦隐藏并记时间戳（toggle 守卫用）。
            if window.label() == menubar::panel::PANEL_LABEL {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Focused(false) => {
                        let _ = window.hide();
                        menubar::panel::note_blur_hide(window.app_handle());
                    }
                    _ => {}
                }
                return;
            }
            // 关闭主窗口 = 隐藏并驻留菜单栏；真退出（菜单“退出”/⌘Q/关机）不拦截。
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let quitting = window
                    .app_handle()
                    .try_state::<menubar::tray::Shared>()
                    .map(|s| s.quitting.load(std::sync::atomic::Ordering::SeqCst))
                    .unwrap_or(false);
                if !quitting {
                    api.prevent_close();
                    menubar::tray::hide_main(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_sessions,
            stage::get_agent_stage,
            stage::list_running_sessions,
            usage::get_session_usage,
            get_conversation,
            get_tree,
            check_session,
            delete_sessions,
            list_cleanup_candidates,
            append_branch_marker,
            open_in_iterm,
            focus_iterm_tab,
            copy_text,
            resume_command_for,
            reveal_session_file,
            reveal_file,
            open_project_dir,
            new_session_in_iterm,
            choose_directory,
            get_session_recap,
            search_prompt_history,
            omp_version,
            omp_update_check,
            omp_update_run,
            mcp_config::mcp_list,
            mcp_config::mcp_get_server,
            mcp_config::mcp_save_server,
            mcp_config::mcp_set_enabled,
            mcp_config::mcp_delete_server,
            mcp_config::mcp_handshake,
            meta::get_meta,
            meta::set_session_meta,
            omp_plugins::omp_plugins_list,
            omp_plugins::omp_plugin_discover,
            omp_plugins::omp_plugin_install,
            omp_plugins::omp_plugin_uninstall,
            omp_plugins::omp_plugin_set_enabled,
            omp_plugins::omp_plugin_upgrade,
            omp_plugins::omp_plugin_check_update,
            omp_plugins::omp_marketplace_update,
            omp_plugins::omp_marketplace_add,
            omp_plugins::omp_marketplace_remove,
            omp_plugins::omp_skills_list,
            omp_plugins::omp_skills_update,
            omp_models::list_models,
            omp_models::get_model_config,
            omp_models::list_agent_details,
            omp_models::update_model_config,
            omp_models::create_agent_definition,
            model_presets::list_model_presets,
            model_presets::save_model_preset,
            model_presets::switch_model_preset,
            model_presets::delete_model_preset,
            model_bench::model_bench_run,
            model_bench::model_bench_history,
            model_bench::model_bench_delete,
            model_bench::model_perf_list,
            model_specs::get_model_specs,
            model_specs::update_model_spec,
            model_specs::create_model_spec,
            memory::memory_overview,
            memory::memory_list,
            memory::memory_detail,
            memory::memory_graph,
            memory::memory_bank_status,
            memory::memory_backups,
            memory::memory_delete_preview,
            memory::memory_delete_items,
            memory::memory_delete_bank,
            memory::memory_restore,
            memory::memory_delete_backup,
            memory::memory_backup_all,
            menubar::tray::get_tray_settings,
            menubar::tray::set_tray_settings,
            menubar::tray::get_tray_preview,
            menubar::tray::tray_focus_session,
            menubar::tray::tray_resume_recent,
            menubar::tray::open_main_window,
            menubar::tray::quit_app,
            menubar::tray::get_build_info,
            get_app_paths,
            superagent::superagent_status,
            superagent::superagent_set_enabled,
            superagent::superagent_restart,
            superagent::superagent_request,
            superagent::superagent_log_tail,
            superagent::superagent_reset_state,
            cheatsheet::get_cheatsheet_remote
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // 退出前先停 Superagent 守护进程，不留子进程。
            if let tauri::RunEvent::Exit = event {
                if let Some(supervisor) = app.try_state::<superagent::supervisor::Supervisor>() {
                    supervisor.stop_blocking();
                }
            }
            // 点 Dock 图标 = 回到主窗口（与「打开主窗口」同路径）。
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                menubar::tray::show_main(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, &event);
        });
}
