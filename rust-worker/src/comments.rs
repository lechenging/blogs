use super::*;

fn valid_status(value: &str) -> bool {
    matches!(value, "pending" | "approved" | "hidden")
}

fn trim(value: &str, limit: usize) -> String {
    value.trim().chars().take(limit).collect()
}

impl Api {
    pub(super) async fn comments(&self) -> ApiResult {
        if self.param("admin") == "true" {
            self.require_admin().await?;
            let status = default(self.param("status"), "pending");
            if !valid_status(status) { return Err((400, "Invalid status")); }
            return self.query("SELECT c.id,c.post_id,c.parent_id,c.author,c.email,c.website,c.content,
                c.status,c.created_at,p.title AS post_title FROM comments c
                LEFT JOIN posts p ON p.id=c.post_id WHERE c.status=?
                ORDER BY c.created_at DESC LIMIT 100", json!([status])).await;
        }
        let post = trim(self.param("post_id"),120);
        if post.is_empty() { return Err((400, "Missing post_id")); }
        self.query("SELECT id,post_id,parent_id,author,website,content,created_at FROM comments
            WHERE post_id=? AND status='approved' AND (parent_id='' OR parent_id IN
            (SELECT id FROM comments WHERE post_id=? AND status='approved' AND parent_id=''))
            ORDER BY created_at ASC", json!([post,post])).await
    }

    pub(super) async fn comment(&self) -> ApiResult {
        let body = self.body().await?;
        let action = text(&body,"action");
        if matches!(action, "moderate" | "delete") {
            self.require_admin().await?;
            let id = trim(text(&body,"id"),80);
            if id.is_empty() { return Err(BAD); }
            if action == "delete" {
                self.query("DELETE FROM comments WHERE id=? OR parent_id=?",json!([id,id])).await?;
            } else {
                let status = trim(text(&body,"status"),20);
                if !valid_status(&status) { return Err(BAD); }
                if status == "approved" {
                    let row = self.first("SELECT parent_id,post_id FROM comments WHERE id=?",json!([id])).await?;
                    if row.is_null() { return Err((404,"Comment not found")); }
                    let parent = text(&row,"parent_id");
                    if !parent.is_empty() && !self.parent_ok(parent,text(&row,"post_id")).await? {
                        return Err((400,"Parent comment is not approved"));
                    }
                }
                if status == "hidden" {
                    self.query("UPDATE comments SET status='hidden' WHERE id=? OR parent_id=?",json!([id,id])).await?;
                } else {
                    self.query("UPDATE comments SET status=? WHERE id=?",json!([status,id])).await?;
                }
            }
            return success();
        }

        let post = trim(text(&body,"post_id"),120);
        let parent = trim(text(&body,"parent_id"),80);
        let author = trim(text(&body,"author"),40);
        let content = trim(text(&body,"content"),1200);
        if post.is_empty() || author.is_empty() || content.is_empty() {
            return Err((400,"Missing required fields"));
        }
        if self.first("SELECT id FROM posts WHERE id=? AND status='publish'",json!([post])).await?.is_null() {
            return Err((404,"Post not found"));
        }
        if !parent.is_empty() && !self.parent_ok(&parent,&post).await? {
            return Err((400,"Parent comment not found"));
        }
        let id = format!("c_{}_{}", self.req.now, &self.req.nonce[..12]);
        self.query("INSERT INTO comments (id,post_id,parent_id,author,email,website,content,status,created_at)
            VALUES (?,?,?,?,?,?,?,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            json!([id,post,parent,author,trim(text(&body,"email"),120),
                trim(text(&body,"website"),160),content])).await?;
        Ok(json!({"success":true,"status":"pending"}))
    }

    async fn parent_ok(&self, id: &str, post: &str) -> Result<bool, Failure> {
        let row = self.first("SELECT id FROM comments WHERE id=? AND post_id=? AND status='approved' AND parent_id=''",
            json!([id,post])).await?;
        Ok(!row.is_null())
    }
}
