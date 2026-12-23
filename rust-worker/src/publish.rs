use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};

impl Api {
    // Legacy GitHub publishing uses the separate environment password, not D1.
    pub(super) async fn publish(&self) -> ApiResult {
        if self.req.password.is_empty() || self.req.authorization != self.req.password {
            return Err(DENIED);
        }
        let body = self.body().await?;
        let id = posts::post_id(&body)?;
        let title = body["title"].as_str().ok_or(BAD)?;
        let content = body["content"].as_str().ok_or(BAD)?;
        let path = format!("posts/{id}.md");
        let old = self.call("github", json!([path,null])).await?;
        self.commit(&path, &old, format!("Publish post: {title}"),content).await
            .map_err(|_| (500,"提交 Markdown 失败"))?;

        let index = "posts-list.json";
        let old = self.call("github", json!([index,null])).await?;
        let mut entries: Vec<Value> = if old.is_null() {
            Vec::new()
        } else {
            let encoded: String = text(&old,"content").split_whitespace().collect();
            let bytes = STANDARD.decode(encoded).map_err(|_| INTERNAL)?;
            serde_json::from_slice(&bytes).map_err(|_| INTERNAL)?
        };
        entries.retain(|post| text(post,"id") != id);
        entries.insert(0,json!({"id":id,"title":title,"date":body["date"],"summary":body["summary"]}));
        let data = serde_json::to_string_pretty(&entries).map_err(|_| INTERNAL)?;
        self.commit(index, &old, format!("Update posts-list.json for: {title}"),&data).await
            .map_err(|_| (500,"更新 posts-list.json 失败"))?;
        success()
    }

    async fn commit(&self, path: &str, previous: &Value, message: String, content: &str) -> ApiResult {
        let mut change = json!({"message":message,"content":STANDARD.encode(content)});
        if !previous.is_null() {
            change["sha"] = json!(previous["sha"].as_str().ok_or(INTERNAL)?);
        }
        self.call("github",json!([path,change])).await
    }
}
