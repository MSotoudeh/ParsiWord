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
pub async fn open_android_notebook_file(handle: State<'_, PluginHandle<tauri::Wry>>, id: String) -> Result<Value, String> {
    handle.run_mobile_plugin("openNotebookFile", serde_json::json!({ "id": id })).map_err(|error| error.to_string())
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
