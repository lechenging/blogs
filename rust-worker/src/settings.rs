use super::*;

const KEYS: [&str; 8] = [
    "site_title", "site_subtitle", "site_categories", "site_series", "site_nav_links",
    "site_layout_mode", "site_popular_limit", "site_r2_domain",
];

impl Api {
    async fn valid_password(&self, candidate: &str) -> Result<bool, Failure> {
        if candidate.is_empty() { return Ok(false); }
        let row = self.first("SELECT value FROM config WHERE key = 'admin_password'", json!([])).await?;
        Ok(candidate == default(text(&row, "value"), &self.req.password))
    }

    pub(super) async fn admin(&self) -> Result<bool, Failure> {
        self.valid_password(&self.req.authorization).await
    }

    pub(super) async fn require_admin(&self) -> Result<(), Failure> {
        if self.admin().await? { Ok(()) } else { Err(DENIED) }
    }

    pub(super) async fn auth(&self) -> ApiResult {
        let body = self.body().await?;
        let action = text(&body, "action");
        if !matches!(action, "login" | "change_password") { return Err(BAD); }
        if !self.valid_password(text(&body, "password")).await? { return Err(DENIED); }
        if action == "change_password" {
            let new_password = text(&body, "newPassword");
            if new_password.trim().is_empty() { return Err(BAD); }
            self.query("INSERT OR REPLACE INTO config (key,value) VALUES ('admin_password',?)",
                       json!([new_password])).await?;
        }
        success()
    }

    pub(super) async fn config(&self) -> ApiResult {
        let rows = self.query("SELECT key,value FROM config WHERE key IN (?,?,?,?,?,?,?,?)", json!(KEYS)).await?;
        let mut result = json!({});
        for row in rows.as_array().ok_or(INTERNAL)? {
            result[text(row, "key")] = row["value"].clone();
        }
        if text(&result, "site_r2_domain").is_empty() && !self.req.public_domain.is_empty() {
            result["site_r2_domain"] = json!(self.req.public_domain);
        }
        Ok(result)
    }

    pub(super) async fn save_config(&self) -> ApiResult {
        let body = self.body().await?;
        let mut statements = Vec::new();
        for key in KEYS {
            let value = match key {
                "site_categories" | "site_series" | "site_nav_links" => {
                    if !body[key].is_array() { return Err(BAD); }
                    body[key].to_string()
                }
                "site_popular_limit" if body[key].is_number() => body[key].to_string(),
                "site_r2_domain" => text(&body, key).trim().to_owned(),
                _ => body[key].as_str().ok_or(BAD)?.to_owned(),
            };
            statements.push(json!(["INSERT OR REPLACE INTO config (key,value) VALUES (?,?)", [key,value]]));
        }
        self.call("batch", json!(statements)).await?;
        success()
    }

    pub(super) async fn domain(&self) -> Result<String, Failure> {
        let row = self.first("SELECT value FROM config WHERE key = 'site_r2_domain'", json!([])).await?;
        let domain = [text(&row, "value"), &self.req.custom_domain, &self.req.public_domain]
            .into_iter().map(|s| s.trim().trim_end_matches('/'))
            .find(|s| !matches!(*s, "" | "undefined" | "null")).unwrap_or_default();
        Ok(if domain.is_empty() || domain.starts_with("https://") || domain.starts_with("http://") {
            domain.to_owned()
        } else {
            format!("https://{domain}")
        })
    }
}
