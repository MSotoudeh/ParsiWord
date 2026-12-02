use std::{collections::HashMap, sync::Mutex, time::{Duration, Instant}};
use futures_util::future::{AbortHandle, AbortRegistration, Abortable};
use serde::{Deserialize, Serialize};

#[derive(Default)]
pub struct LlmRequests(Mutex<HashMap<String, Pending>>);
struct Pending { created: Instant, handle: AbortHandle, registration: Option<AbortRegistration> }
impl LlmRequests {
    fn register(&self, id: &str, cancel: bool) -> Result<Option<AbortRegistration>, String> {
        if id.len() != 36 || !id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') { return Err("LLM_CONFIG".into()); }
        let mut entries = self.0.lock().map_err(|_| "LLM_NETWORK")?;
        entries.retain(|_, entry| entry.created.elapsed() < Duration::from_secs(120));
        if !entries.contains_key(id) && entries.len() >= 32 { return Err("LLM_NETWORK".into()); }
        let entry = entries.entry(id.into()).or_insert_with(|| {
            let (handle, registration) = AbortHandle::new_pair();
            Pending { created: Instant::now(), handle, registration: Some(registration) }
        });
        if cancel { entry.handle.abort(); Ok(None) }
        else { entry.registration.take().map(Some).ok_or_else(|| "LLM_CONFIG".into()) }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LlmRequest { url: String, headers: HashMap<String, String>, body: String }
#[derive(Serialize)]
pub struct LlmResponse { status: u16, body: String }
fn validate(request: &LlmRequest) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(&request.url).map_err(|_| "LLM_CONFIG")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || local && url.scheme() == "http") || !url.username().is_empty()
        || url.password().is_some() || url.query().is_some() || url.fragment().is_some()
        || !["/responses", "/messages", "/chat/completions"].iter().any(|suffix| url.path().ends_with(suffix))
        || request.body.len() > 262144 || request.headers.len() > 5 { return Err("LLM_CONFIG".into()); }
    for (name, value) in &request.headers {
        if !matches!(name.to_ascii_lowercase().as_str(), "content-type" | "authorization" | "x-api-key" | "anthropic-version" | "anthropic-dangerous-direct-browser-access")
            || value.len() > 4096 || value.contains(['\r', '\n']) { return Err("LLM_CONFIG".into()); }
    }
    serde_json::from_str::<serde_json::Value>(&request.body).map_err(|_| "LLM_CONFIG")?;
    Ok(url)
}
async fn send(request: LlmRequest) -> Result<LlmResponse, String> {
    let url = validate(&request)?;
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(60)).build().map_err(|_| "LLM_NETWORK")?;
    let mut call = client.post(url).body(request.body);
    for (name, value) in request.headers { call = call.header(name, value); }
    let mut response = call.send().await.map_err(|_| "LLM_NETWORK")?;
    let status = response.status().as_u16();
    // Do not forward redirects, cookies, headers or raw error bodies to the editor.
    if !(200..300).contains(&status) { return Ok(LlmResponse { status, body: String::new() }); }
    let maximum = 2 * 1024 * 1024;
    if response.content_length().is_some_and(|len| len > maximum as u64) { return Err("LLM_TOO_LARGE".into()); }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "LLM_NETWORK")? {
        if data.len() + chunk.len() > maximum { return Err("LLM_TOO_LARGE".into()); }
        data.extend_from_slice(&chunk);
    }
    Ok(LlmResponse { status, body: String::from_utf8(data).map_err(|_| "LLM_RESPONSE")? })
}
#[tauri::command]
pub async fn llm_api_request(state: tauri::State<'_, LlmRequests>, request_id: String, request: LlmRequest) -> Result<LlmResponse, String> {
    let registration = state.register(&request_id, false)?.ok_or("LLM_CONFIG")?;
    let result = Abortable::new(send(request), registration).await.unwrap_or_else(|_| Err("LLM_CANCELLED".into()));
    if let Ok(mut entries) = state.0.lock() { entries.remove(&request_id); }
    result
}
#[tauri::command]
pub fn llm_api_cancel(state: tauri::State<'_, LlmRequests>, request_id: String) -> Result<(), String> {
    state.register(&request_id, true).map(|_| ())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn request(url: &str) -> LlmRequest { LlmRequest { url: url.into(), headers: HashMap::new(), body: "{}".into() } }
    #[test]
    fn validates_destination_and_headers() {
        for url in ["https://api.openai.com/v1/responses", "http://127.0.0.1:11434/v1/chat/completions"] { assert!(validate(&request(url)).is_ok()); }
        for url in ["http://remote.example/v1/messages", "https://key@host/v1/messages", "https://host/v1/messages?key=a", "file:///messages", "https://host/other"] { assert!(validate(&request(url)).is_err()); }
        let mut bad = request("https://host/v1/messages");
        bad.headers.insert("Cookie".into(), "a=b".into());
        assert!(validate(&bad).is_err());
    }
    #[test]
    fn cancellation_before_registration_is_retained_and_duplicate_requests_are_rejected() {
        let state = LlmRequests::default();
        let id = "83d551b8-0b75-4469-886e-467983b177a8";
        state.register(id, true).unwrap();
        let registration = state.register(id, false).unwrap().unwrap();
        assert!(Abortable::new(std::future::ready(()), registration).is_aborted());
        assert!(state.register(id, false).is_err());
    }
}
