//! 画面推理进程，一个可执行文件、两个子命令，各自载入一个 ONNX 模型。合成一个是因为两边都静态链一份 tract，分开要多带约 25 MB：
//!
//! - `vision-worker face-detect <model.onnx>`：人脸检测（`crates/face-detect`）；
//! - `vision-worker matte <model.onnx> <边长> <均值 r,g,b> <方差 r,g,b>`：抠像（`crates/matte`）。
//!
//! stdio 的 JSON 行，与 Engine Host、Model Worker 同一套形状（`process-host` 的 `JsonLineWorker`），主循环在 `serve.rs`：
//!
//! - 载入模型后推送 `{"event":"ready","params":{"loadMs":…}}`；载入失败时在 stderr 写原因、以 1 退出（在途请求随之失败）。
//! - 不认识的方法答 `UNKNOWN_METHOD`，参数形状不对答 `INVALID_REQUEST`。
//! - stdin 关闭即退出。
//!
//! 错误说明是给 Runtime 日志看的开发者文字，不是给人看的界面文字。

mod serve;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Instant;

use face_detect::FaceDetector;
use matte::{Matte, MatteOptions};
use serde::Deserialize;
use serde_json::{Value, json};
use serve::{Reply, Request, params, serve};

const USAGE: &str =
    "usage: vision-worker face-detect <model.onnx>\n       vision-worker matte <model.onnx> <side> <mean r,g,b> <std r,g,b>";

/// `{"method":"detect","params":{"file":"<PNG 或 JPEG 的绝对路径>"}}`，
/// 结果 `{"faces":[{x,y,w,h,score}],"width":…,"height":…,"ms":…}`；读不了的图或推理失败是 `DETECT_FAILED`。
#[derive(Deserialize)]
struct DetectParams {
    file: PathBuf,
}

/// `{"method":"matte","params":{"input":"<PNG 或 JPEG 的绝对路径>","output":"<PNG 的绝对路径>","temporal":0.3,"reset":false}}`，
/// 结果 `{"width":…,"height":…,"coverage":…,"ms":…}`；读不了的图或推理失败是 `MATTE_FAILED`。
#[derive(Deserialize)]
struct MatteParams {
    input: PathBuf,
    output: PathBuf,
    #[serde(default)]
    temporal: f32,
    #[serde(default)]
    reset: bool,
}

fn main() {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let args: Vec<&OsString> = args.iter().collect();
    match args.as_slice() {
        [command, model] if *command == "face-detect" => {
            let model = Path::new(model);
            serve(model, || FaceDetector::load(model), detect);
        }
        [command, model, options @ ..] if *command == "matte" => {
            let Some(options) = matte_options(options) else { usage() };
            let model = Path::new(model);
            serve(model, || Matte::load(model, options), matte_frame);
        }
        _ => usage(),
    }
}

fn usage() -> ! {
    eprintln!("{USAGE}");
    std::process::exit(2);
}

fn triple(text: &str) -> Option<[f32; 3]> {
    let parts: Vec<f32> = text.split(',').map(|part| part.trim().parse().ok()).collect::<Option<_>>()?;
    <[f32; 3]>::try_from(parts).ok()
}

fn matte_options(args: &[&OsString]) -> Option<MatteOptions> {
    let [side, mean, std] = args else { return None };
    Some(MatteOptions {
        side: side.to_str()?.parse().ok().filter(|side| *side > 0)?,
        mean: triple(mean.to_str()?)?,
        std: triple(std.to_str()?)?,
    })
}

fn detect(detector: &mut FaceDetector, request: &Request) -> Reply {
    let DetectParams { file } = params(request, "detect")?;
    let started = Instant::now();
    let (faces, width, height) = detector
        .detect_file(&file)
        .map_err(|error| ("DETECT_FAILED", format!("{error:#}")))?;
    Ok(json!({ "faces": faces, "width": width, "height": height, "ms": elapsed_ms(started) }))
}

fn matte_frame(matte: &mut Matte, request: &Request) -> Reply {
    let MatteParams {
        input,
        output,
        temporal,
        reset,
    } = params(request, "matte")?;
    let started = Instant::now();
    let outcome = matte
        .matte_file(&input, &output, temporal, reset)
        .map_err(|error| ("MATTE_FAILED", format!("{error:#}")))?;
    Ok(json!({
        "width": outcome.width,
        "height": outcome.height,
        "coverage": outcome.coverage,
        "ms": elapsed_ms(started),
    }))
}

fn elapsed_ms(started: Instant) -> Value {
    json!(started.elapsed().as_millis() as u64)
}
