use super::*;
use std::collections::BTreeSet;

const FIELDS: &str = "id,title,summary,date,views,category,series,cover,layout_mode,status,weight";

pub(super) fn post_id(body: &Value) -> Result<&str, Failure> {
    let id = text(body, "id");
    if id.trim().is_empty() || id.contains('/') || id.contains('\\') || matches!(id, "." | "..") {
        return Err(BAD);
    }
    Ok(id)
}

fn number(value: &str, fallback: u32) -> u32 {
    value.parse().ok().filter(|n| *n > 0).unwrap_or(fallback)
}

// Only collect root-level files with the timestamp-nonce names produced by upload.
fn images<'a>(markdown: &'a str, domain: &str) -> BTreeSet<&'a str> {
    if domain.is_empty() { return BTreeSet::new(); }
    let prefix = format!("{domain}/");
    markdown.split(prefix.as_str()).skip(1)
        .filter_map(|rest| rest.split(|c: char| c.is_whitespace() || matches!(c, ')' | '?' | '#' | '"' | '\'' | '>')).next())
        .filter(|key| {
            let Some((stem, ext)) = key.rsplit_once('.') else { return false };
            let Some((time, nonce)) = stem.split_once('-') else { return false };
            time.len() == 13 && time.bytes().all(|b| b.is_ascii_digit())
                && !nonce.is_empty() && nonce.bytes().all(|b| b.is_ascii_alphanumeric())
                && !ext.is_empty() && ext.bytes().all(|b| b.is_ascii_alphanumeric())
        }).collect()
}

impl Api {
    pub(super) async fn list_posts(&self) -> ApiResult {
        let admin = self.admin().await?;
        let mut filters = Vec::new();
        if !admin { filters.push("status = 'publish'"); }
        let where_sql = |parts: &[&str]| {
            if parts.is_empty() { String::new() } else { format!(" WHERE {}", parts.join(" AND ")) }
        };
        let id = self.param("id");
        if !id.is_empty() {
            filters.push("id = ?");
            let sql = format!("SELECT {FIELDS} FROM posts{}", where_sql(&filters));
            let row = self.first(&sql, json!([id])).await?;
            return if row.is_null() { Err((404, "Not found")) } else { Ok(row) };
        }
        if !self.param("get_nav_meta").is_empty() {
            let sql = format!("SELECT DISTINCT series,category FROM posts{}", where_sql(&filters));
            let rows = self.query(&sql, json!([])).await?;
            let mut map: HashMap<&str, Vec<&str>> = HashMap::new();
            for row in rows.as_array().ok_or(INTERNAL)? {
                let series = default(text(row, "series"), "默认系列");
                let category = default(text(row, "category"), "未分类");
                let entry = map.entry(series).or_default();
                if !entry.contains(&category) { entry.push(category); }
            }
            return Ok(json!(map));
        }
        if !self.param("popular").is_empty() {
            let sql = format!("SELECT id,title,date,views,cover FROM posts{} ORDER BY views DESC LIMIT ?", where_sql(&filters));
            return self.query(&sql, json!([number(self.param("popular"), 5)])).await;
        }

        let mut args = Vec::new();
        let q = self.param("q");
        if !q.is_empty() {
            filters.push("(title LIKE ? OR summary LIKE ?)");
            args.extend([json!(format!("%{q}%")), json!(format!("%{q}%"))]);
        }
        for (key, clause) in [("category", "category = ?"), ("series", "series = ?")] {
            if !self.param(key).is_empty() {
                filters.push(clause);
                args.push(json!(self.param(key)));
            }
        }
        let conditions = where_sql(&filters);
        let count = self.first(&format!("SELECT COUNT(*) AS count FROM posts{conditions}"), json!(args)).await?;
        let page = number(self.param("page"), 1);
        let limit = number(self.param("limit"), 12);
        args.extend([json!(limit), json!(u64::from(page - 1) * u64::from(limit))]);
        let sql = format!("SELECT {FIELDS} FROM posts{conditions} ORDER BY weight DESC,date DESC LIMIT ? OFFSET ?");
        let results = self.query(&sql, json!(args)).await?;
        Ok(json!({"results": results, "total": count["count"], "page": page, "limit": limit}))
    }

    pub(super) async fn save_post(&self) -> ApiResult {
        let body = self.body().await?;
        let id = post_id(&body)?;
        let title = body["title"].as_str().ok_or(BAD)?;
        let content = body["content"].as_str().ok_or(BAD)?;
        let date = body["date"].as_str().ok_or(BAD)?;
        let weight = body["weight"].as_i64().or_else(|| text(&body,"weight").parse().ok()).unwrap_or(0);
        self.call("write", json!([format!("posts/{id}.md"), content])).await?;
        self.query("INSERT INTO posts (id,title,summary,date,category,cover,series,layout_mode,status,weight,views)
            VALUES (?,?,?,?,?,?,?,?,?,?,0)
            ON CONFLICT(id) DO UPDATE SET title=excluded.title, summary=excluded.summary,
            category=excluded.category, cover=excluded.cover, series=excluded.series,
            layout_mode=excluded.layout_mode, status=excluded.status, weight=excluded.weight",
            json!([id,title,text(&body,"summary"),date,default(text(&body,"category"),"未分类"),
                text(&body,"cover"),default(text(&body,"series"),"默认系列"),
                default(text(&body,"layout_mode"),"standard"),default(text(&body,"status"),"publish"),weight])).await?;
        success()
    }

    pub(super) async fn views(&self) -> ApiResult {
        let id = self.param("id");
        if id.is_empty() { return Err((400, "Missing id")); }
        let row = self.first("UPDATE posts SET views=views+1 WHERE id=? RETURNING views", json!([id])).await?;
        Ok(json!({"views": row["views"].as_i64().unwrap_or(0)}))
    }

    pub(super) async fn upload(&self) -> ApiResult {
        let domain = self.domain().await?;
        let base = default(&domain, &self.req.origin);
        let stem = format!("{}-{}", self.req.now, &self.req.nonce[..12]);
        let key = self.call("upload", json!(stem)).await?;
        let key = key.as_str().ok_or((400,"No file"))?;
        Ok(json!({"url":format!("{base}/{key}")}))
    }

    pub(super) async fn delete_post(&self) -> ApiResult {
        let body = self.body().await?;
        let id = post_id(&body)?;
        let key = format!("posts/{id}.md");
        let md = self.call("read", json!(key)).await?;
        let domain = self.domain().await?;
        self.call("batch", json!([
            ["DELETE FROM comments WHERE post_id = ?", [id]],
            ["DELETE FROM posts WHERE id = ?", [id]]
        ])).await?;
        self.call("remove", json!(key)).await?;
        for image in images(md.as_str().unwrap_or_default(), &domain) {
            let _ = self.call("remove", json!(image)).await;
        }
        success()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_ignores_posts_external_and_unrelated_objects() {
        let md = "https://img.test/1700000000000-abcde.png?v=1 https://img.test/posts/a.md
                  https://other.test/1700000000000-fghij.jpg https://img.test/logo.png";
        assert_eq!(images(md,"https://img.test"), BTreeSet::from(["1700000000000-abcde.png"]));
        assert!(images(md,"").is_empty());
    }
}
