//! drone-api: the simulator's HTTP API and static host.
//!
//! Serves the single-page app from STATIC_DIR and the JSON API under /api,
//! with every non-public path behind an operator session.

mod app;
mod auth;
mod config;
mod rate_limit;
mod routes;

#[cfg(test)]
mod tests;

use std::net::SocketAddr;

use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,tower_http=warn".into()),
        )
        .init();

    let cfg = config::Config::from_env();
    if cfg.auth_disabled() {
        tracing::warn!(
            "APP_ENV=development and no AUTH_SECRET/OPERATOR_PASSWORD: login is DISABLED"
        );
    } else if !cfg.auth_configured() {
        tracing::error!(
            "AUTH_SECRET and OPERATOR_PASSWORD are not set: every protected route will fail closed"
        );
    }
    if cfg.anthropic_api_key.is_none() {
        tracing::warn!("ANTHROPIC_API_KEY is not set: the AI assistant is disabled");
    }
    tracing::info!(
        "static dir {}, flight logs {}",
        cfg.static_dir.display(),
        cfg.flight_logs_dir.display()
    );
    if !cfg.static_dir.join("index.html").exists() {
        tracing::warn!(
            "no index.html in {}: only /api is served",
            cfg.static_dir.display()
        );
    }

    let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let addr: SocketAddr = format!("{host}:{port}").parse().expect("valid HOST:PORT");

    let state = app::AppState::new(cfg);
    let router = app::router(state).layer(TraceLayer::new_for_http());

    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    tracing::info!("drone-api listening on http://{addr}");
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .expect("server");
}

/// Ctrl-C locally, SIGTERM from Docker / Railway.
async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {},
        () = term => {},
    }
    tracing::info!("shutting down");
}
