use serde_json::Value;
use tauri::{Manager, Runtime, State, plugin::{Builder, PluginHandle, TauriPlugin}};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("android-documents")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.parsiword.mobile", "DocumentPlugin")?;
            app.manage(handle);
            Ok(())
        })
        .build()
}

#[tauri::command]
pub async fn pick_android_document(handle: State<'_, PluginHandle<tauri::Wry>>) -> Result<Value, String> {
    handle.run_mobile_plugin("pick", ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn next_android_document(handle: State<'_, PluginHandle<tauri::Wry>>) -> Result<Value, String> {
    handle.run_mobile_plugin("next", ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_android_document(handle: State<'_, PluginHandle<tauri::Wry>>, id: String, base: String, body: String) -> Result<Value, String> {
    handle.run_mobile_plugin("save", serde_json::json!({ "id": id, "base": base, "body": body }))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn pick_android_notebook(handle: State<'_, PluginHandle<tauri::Wry>>) -> Result<Value, String> {
    handle.run_mobile_plugin("pickNotebook", ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn open_android_notebook_file(handle: State<'_, PluginHandle<tauri::Wry>>, id: String, selection: String) -> Result<Value, String> {
    handle.run_mobile_plugin("openNotebookFile", serde_json::json!({ "id": id, "selection": selection })).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn reopen_android_document(handle: State<'_, PluginHandle<tauri::Wry>>, id: String) -> Result<Value, String> {
    handle.run_mobile_plugin("reopen", serde_json::json!({ "id": id })).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn android_file_recoveries(handle: State<'_, PluginHandle<tauri::Wry>>) -> Result<Value, String> {
    handle.run_mobile_plugin("recoveries", ()).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn open_android_file_recovery(handle: State<'_, PluginHandle<tauri::Wry>>, id: String) -> Result<Value, String> {
    handle.run_mobile_plugin("openRecovery", serde_json::json!({ "id": id })).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn android_notebook_scan(handle: State<'_, PluginHandle<tauri::Wry>>, body: String, selection: String) -> Result<Value, String> { handle.run_mobile_plugin("scanNotebook", serde_json::json!({"body":body,"selection":selection})).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_notebook_cancel(handle: State<'_, PluginHandle<tauri::Wry>>, selection: String) -> Result<Value, String> { handle.run_mobile_plugin("cancelNotebookScan", serde_json::json!({"selection":selection})).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_notebook_mutate(handle: State<'_, PluginHandle<tauri::Wry>>, body: String, selection: String) -> Result<Value, String> { handle.run_mobile_plugin("mutateNotebook", serde_json::json!({"body":body,"selection":selection})).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_notebook_info(handle: State<'_, PluginHandle<tauri::Wry>>, id: String, selection: String) -> Result<Value, String> { handle.run_mobile_plugin("notebookInfo", serde_json::json!({"id":id,"selection":selection})).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_notebook_read(handle: State<'_, PluginHandle<tauri::Wry>>, id: String, selection: String) -> Result<Value, String> { handle.run_mobile_plugin("readNotebookFile", serde_json::json!({"id":id,"selection":selection})).map_err(|error| error.to_string()) }

#[tauri::command]
pub async fn android_capture_ink(handle: State<'_, PluginHandle<tauri::Wry>>, body: String, session: String) -> Result<Value, String> {
    if body.len() > 8 * 1024 * 1024 || session.len() > 1024 { return Err("INK_INVALID".into()); }
    handle.run_mobile_plugin("captureInk", serde_json::json!({"body":body,"session":session})).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn android_download_ink_model(handle: State<'_, PluginHandle<tauri::Wry>>, language: String) -> Result<Value, String> { handle.run_mobile_plugin("downloadInkModel", serde_json::json!({"language":language})).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_recognize_ink(handle: State<'_, PluginHandle<tauri::Wry>>, body: String, language: String) -> Result<Value, String> {
    if body.len() > 8 * 1024 * 1024 { return Err("INK_INVALID".into()); }
    handle.run_mobile_plugin("recognizeInk", serde_json::json!({"body":body,"language":language})).map_err(|error| error.to_string())
}
#[tauri::command]
pub async fn android_screen_privacy(handle: State<'_, PluginHandle<tauri::Wry>>, enabled: bool) -> Result<Value, String> { handle.run_mobile_plugin("screenPrivacy", serde_json::json!({"enabled":enabled})).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_privacy_state(handle: State<'_, PluginHandle<tauri::Wry>>) -> Result<Value, String> { handle.run_mobile_plugin("privacyState", ()).map_err(|error| error.to_string()) }
#[tauri::command]
pub async fn android_remove_ink(handle: State<'_, PluginHandle<tauri::Wry>>, session: String) -> Result<Value, String> {
    if session.len() > 1024 { return Err("INK_INVALID".into()); }
    handle.run_mobile_plugin("removeInk", serde_json::json!({"session":session})).map_err(|error| error.to_string())
}
