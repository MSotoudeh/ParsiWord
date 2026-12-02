#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(llm_api::LlmRequests::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android_documents::init()).invoke_handler(tauri::generate_handler![
        google_fonts::google_font_request,
        llm_api::llm_api_request,
        llm_api::llm_api_cancel,
        android_documents::pick_android_document,
        android_documents::reopen_android_document,
        android_documents::android_file_recoveries,
        android_documents::open_android_file_recovery,
        android_documents::next_android_document,
        android_documents::save_android_document,
        android_documents::pick_android_notebook,
        android_documents::open_android_notebook_file,
    ]);
    #[cfg(not(target_os = "android"))]
    let builder = builder.invoke_handler(tauri::generate_handler![google_fonts::google_font_request, llm_api::llm_api_request, llm_api::llm_api_cancel]);
    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(target_os = "android")]
mod android_documents;
mod google_fonts;

mod llm_api;
