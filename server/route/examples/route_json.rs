//! Runs route requests from a JSON array on stdin and prints, per request,
//! the streamed events and the batch result. Used to compare against the
//! former Python planner; DSM paths come from DSM_PATH / DSM_PATH_CHICHAWATNI.
//!
//!   cargo run --release -p drone-route --example route_json < cases.json

use drone_route::Planner;
use serde_json::{Value, json};
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let cases: Vec<Value> = serde_json::from_str(&input).unwrap();
    let planner = Planner::from_env();
    let mut out = Vec::new();
    for case in cases {
        let body = serde_json::to_vec(&case).unwrap();
        let result = match planner.prepare(&body) {
            Err(e) => json!({ "error": { "status": e.status, "detail": e.public_detail() } }),
            Ok(job) => {
                let mut events = Vec::new();
                planner.stream(&job, |e| {
                    events.push(e);
                    true
                });
                let batch = match planner.route(&job, &Default::default()) {
                    Ok(v) => v,
                    Err(e) => {
                        json!({ "error": { "status": e.status, "detail": e.public_detail() } })
                    }
                };
                json!({ "stream": events, "batch": batch })
            }
        };
        out.push(result);
    }
    println!("{}", serde_json::to_string(&out).unwrap());
}
