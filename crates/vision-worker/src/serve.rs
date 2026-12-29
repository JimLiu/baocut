//! 载入一个模型、逐行应答的主循环：两个子命令共用。

use std::io::{self, BufRead, Write};
use std::path::Path;
use std::time::Instant;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Request {
    id: Value,
    method: String,
    #[serde(default)]
    params: Value,
}

/// 结果，或错误码与说明。
pub type Reply = Result<Value, (&'static str, String)>;

/// 核对方法名、取出参数：子命令只认一个方法。
pub fn params<T: DeserializeOwned>(request: &Request, method: &str) -> Result<T, (&'static str, String)> {
    if request.method != method {
        return Err(("UNKNOWN_METHOD", format!("unknown method {}", request.method)));
    }
    serde_json::from_value(request.params.clone()).map_err(|error| ("INVALID_REQUEST", error.to_string()))
}

/// 载入模型、报 `ready`，然后读到 stdin 关闭为止；载入失败以 1 退出。
pub fn serve<M>(model: &Path, load: impl FnOnce() -> anyhow::Result<M>, handle: impl Fn(&mut M, &Request) -> Reply) {
    let started = Instant::now();
    let mut loaded = match load() {
        Ok(loaded) => loaded,
        Err(error) => {
            eprintln!("cannot load model {}: {error:#}", model.display());
            std::process::exit(1);
        }
    };
    let mut out = io::stdout().lock();
    emit(
        &mut out,
        json!({ "event": "ready", "params": { "loadMs": started.elapsed().as_millis() as u64 } }),
    );
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let request = match serde_json::from_str::<Request>(&line) {
            Ok(request) => request,
            Err(error) => {
                eprintln!("bad request line: {error}");
                continue;
            }
        };
        let reply = match handle(&mut loaded, &request) {
            Ok(result) => json!({ "id": request.id, "result": result }),
            Err((code, message)) => json!({ "id": request.id, "error": { "code": code, "message": message } }),
        };
        emit(&mut out, reply);
    }
}

fn emit(out: &mut impl Write, value: Value) {
    // stdout 关了（父进程走了）就没什么可做的了。
    if writeln!(out, "{value}").and_then(|()| out.flush()).is_err() {
        std::process::exit(0);
    }
}
