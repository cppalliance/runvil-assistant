//! Explicit routes keep missing assets and arbitrary paths out of the filesystem.

use axum::Router;
use axum::http::header::CONTENT_TYPE;
use axum::routing;

pub(super) fn routes() -> Router {
    Router::new()
        .route(
            "/",
            routing::get(async || {
                axum::response::Html(include_str!(concat!(env!("OUT_DIR"), "/index.html")))
            }),
        )
        .route(
            "/app.js",
            routing::get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!(concat!(env!("OUT_DIR"), "/app.js")),
                )
            }),
        )
        .route(
            "/find-regex-worker.js",
            routing::get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!(concat!(env!("OUT_DIR"), "/find-regex-worker.js")),
                )
            }),
        )
        .route(
            "/app.css",
            routing::get(async || {
                (
                    [(CONTENT_TYPE, "text/css")],
                    include_str!(concat!(env!("OUT_DIR"), "/app.css")),
                )
            }),
        )
}
