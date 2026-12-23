use js_sys::{Function, Promise};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

mod comments;
mod posts;
mod publish;
mod settings;

type Failure = (u16, &'static str);
type ApiResult = Result<Value, Failure>;
const INTERNAL: Failure = (500, "Internal Server Error");
const BAD: Failure = (400, "Bad Request");
const DENIED: Failure = (401, "Unauthorized");

#[derive(Deserialize)]
struct Request {
    path: String,
    method: String,
    origin: String,
    query: HashMap<String, String>,
    authorization: String,
    password: String,
    custom_domain: String,
    public_domain: String,
    now: u64,
    nonce: String,
}

struct Api {
    req: Request,
    invoke: Function,
}

fn text<'a>(obj: &'a Value, key: &str) -> &'a str {
    obj[key].as_str().unwrap_or_default()
}

fn default<'a>(s: &'a str, fallback: &'a str) -> &'a str {
    if s.is_empty() { fallback } else { s }
}

fn success() -> ApiResult {
    Ok(json!({"success": true}))
}

impl Api {
    fn param(&self, name: &str) -> &str {
        self.req.query.get(name).map(String::as_str).unwrap_or_default()
    }

    async fn call(&self, op: &str, args: Value) -> ApiResult {
        let promise = self.invoke.call2(&JsValue::UNDEFINED, &op.into(), &args.to_string().into())
            .map_err(|_| INTERNAL)?;
        let result = JsFuture::from(Promise::resolve(&promise)).await.map_err(|_| INTERNAL)?;
        serde_json::from_str(&result.as_string().ok_or(INTERNAL)?).map_err(|_| INTERNAL)
    }

    async fn body(&self) -> ApiResult {
        let body = self.call("body", Value::Null).await.map_err(|_| (400, "Invalid JSON"))?;
        if !body.is_object() { return Err(BAD); }
        Ok(body)
    }

    async fn query(&self, sql: &str, args: Value) -> ApiResult {
        self.call("query", json!([sql, args])).await
    }

    async fn first(&self, sql: &str, args: Value) -> ApiResult {
        Ok(self.query(sql, args).await?.get(0).cloned().unwrap_or(Value::Null))
    }

    async fn route(&self) -> ApiResult {
        let path = self.req.path.trim_end_matches('/');
        match (self.req.method.as_str(), path) {
            ("GET", "/api/posts") => self.list_posts().await,
            ("GET", "/api/config") => self.config().await,
            ("GET", "/api/comments") => self.comments().await,
            ("POST", "/api/comments") => self.comment().await,
            ("POST", "/api/auth") => self.auth().await,
            ("POST", "/api/views") => self.views().await,
            ("POST", "/api/publish") => self.publish().await,
            ("POST", "/api/config" | "/api/posts" | "/api/upload" | "/api/delete") => {
                self.require_admin().await?;
                match path {
                    "/api/config" => self.save_config().await,
                    "/api/posts" => self.save_post().await,
                    "/api/upload" => self.upload().await,
                    _ => self.delete_post().await,
                }
            }
            (_, "/api/posts" | "/api/config" | "/api/comments" | "/api/auth" | "/api/views"
                | "/api/upload" | "/api/delete" | "/api/publish") => Err((405, "Method not allowed")),
            _ => Err((404, "Not found")),
        }
    }
}

#[wasm_bindgen]
pub async fn handle(meta: String, invoke: Function) -> String {
    let response = match serde_json::from_str::<Request>(&meta) {
        Ok(req) => Api { req, invoke }.route().await,
        Err(_) => Err(INTERNAL),
    };
    match response {
        Ok(body) => json!({"status": 200, "body": body, "json": true}),
        Err((status, message)) => json!({"status": status, "body": message, "json": false}),
    }.to_string()
}
