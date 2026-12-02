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
        android_documents::android_notebook_scan,
        android_documents::android_notebook_cancel,
        android_documents::android_notebook_mutate,
        android_documents::android_notebook_info,
        android_documents::android_notebook_read,
        android_documents::android_capture_ink,
        android_documents::android_download_ink_model,
        android_documents::android_recognize_ink,
        android_documents::android_screen_privacy,
        android_documents::android_privacy_state,
        android_documents::android_remove_ink,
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
