//! Runtime configuration, read once from the environment at startup.

use std::{env, path::PathBuf};

#[derive(Clone, Debug)]
pub struct Config {
    /// `APP_ENV=development` relaxes auth (see [`Config::auth_disabled`]).
    /// Anything else, including unset, is treated as production.
    pub production: bool,

    pub auth_secret: Option<String>,
    pub operator_email: String,
    pub operator_password: Option<String>,
    pub bridge_secret: Option<String>,

    pub relay_token: Option<String>,
    pub relay_allowed_hosts: Vec<String>,

    pub anthropic_api_key: Option<String>,
    pub anthropic_base_url: String,
    pub anthropic_model: String,
    pub chat_rate_limit_per_min: u32,

    pub geocode_url: String,
    pub geocode_user_agent: String,

    pub route_url: String,
    pub route_api_key: Option<String>,

    pub flight_logs_dir: PathBuf,
    pub flight_logs_max_files: usize,

    pub trusted_proxy_hops: usize,
    pub static_dir: PathBuf,
}

fn var(name: &str) -> Option<String> {
    env::var(name).ok().filter(|v| !v.is_empty())
}

fn parse_or<T: std::str::FromStr>(name: &str, default: T) -> T {
    var(name).and_then(|v| v.parse().ok()).unwrap_or(default)
}

impl Config {
    pub fn from_env() -> Self {
        let route_url = var("DRONE_ROUTE_URL").unwrap_or_else(|| {
            format!(
                "http://localhost:{}",
                var("DRONE_ROUTE_PORT").unwrap_or_else(|| "8000".into())
            )
        });
        Self {
            production: var("APP_ENV").as_deref() != Some("development"),
            auth_secret: var("AUTH_SECRET"),
            operator_email: var("OPERATOR_EMAIL")
                .unwrap_or_else(|| "operator".into())
                .to_lowercase(),
            operator_password: var("OPERATOR_PASSWORD"),
            bridge_secret: var("BRIDGE_SECRET"),
            relay_token: var("RELAY_TOKEN"),
            relay_allowed_hosts: var("RELAY_ALLOWED_HOSTS")
                .unwrap_or_else(|| "*.trycloudflare.com".into())
                .split(',')
                .map(|p| p.trim().to_lowercase())
                .filter(|p| !p.is_empty())
                .collect(),
            anthropic_api_key: var("ANTHROPIC_API_KEY"),
            anthropic_base_url: var("ANTHROPIC_BASE_URL")
                .unwrap_or_else(|| "https://api.anthropic.com".into()),
            anthropic_model: var("ANTHROPIC_MODEL")
                .unwrap_or_else(|| "claude-haiku-4-5-20251001".into()),
            chat_rate_limit_per_min: parse_or("CHAT_RATE_LIMIT_PER_MIN", 20),
            geocode_url: var("GEOCODE_URL")
                .unwrap_or_else(|| "https://nominatim.openstreetmap.org/search".into()),
            geocode_user_agent: var("GEOCODE_USER_AGENT").unwrap_or_else(|| {
                "drone-simulator (https://github.com/airotics-os/drone-simulator)".into()
            }),
            route_url: route_url.trim_end_matches('/').to_string(),
            route_api_key: var("ROUTE_API_KEY"),
            flight_logs_dir: var("FLIGHT_LOGS_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("mavlink/backend/flight-logs")),
            flight_logs_max_files: parse_or("FLIGHT_LOGS_MAX_FILES", 2000),
            trusted_proxy_hops: parse_or("TRUSTED_PROXY_HOPS", 1usize).max(1),
            static_dir: var("STATIC_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("dist")),
        }
    }

    pub fn auth_configured(&self) -> bool {
        self.auth_secret.is_some() && self.operator_password.is_some()
    }

    /// Dev convenience: no credentials configured outside production → open.
    pub fn auth_disabled(&self) -> bool {
        !self.auth_configured() && !self.production
    }
}
