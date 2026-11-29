//! 本地图片放大（capability `upscale`，Model Worker 协议规范 §2.5.7）：引擎 trait、本构建认识的 family 与 `job.run` 的编排。
//!
//! 一次运行放大一张图：读输入（PNG、JPEG、WebP，按文件头认）→ 引擎逐块放大（`job.progress` 的 `tiles`：开始时报 `0/n`，
//! 每完成一块报一次）→ 写 staging 里的 `upscaled.png`（`baocut.image-png/v1`）。阶段：`upscaling` → `encoding`。
//!
//! 引擎只放大 RGB；源图带透明时，透明通道按 Lanczos 单独缩放后并回（与 Real-ESRGAN 另行放大透明通道同一个意思）。
//!
//! 倍数、「创意」档或尺寸做不到在开跑前报 `MODEL_UNSUPPORTED`（`details.reason: 'unsupported-request'`）；Runtime 在提交时已按
//! 模型的描述拒绝过，这里是兜底。输入读不出、解不开是 `INPUT_UNREADABLE`（`details.input: 'image'`）；引擎内部的其余失败是
//! `INFERENCE_FAILED`（细节只写 stderr，消息里不带路径）。取消：引擎在块间（candle 另在块内）查看取消标志，之后结果是
//! `outcome: 'cancelled'`，不写输出。

use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use anyhow::Result;
use serde_json::json;

use super::kandinsky_sr::{self, DitConfig, TileModel, TileProgress, UpscaleRequest};
use super::{Cancelled, RawImage, job::decode_image, png};
use crate::asr_result::sha256_hex;
use crate::bundle::{FAMILY_KANDINSKY_IMAGE_SR, VerifiedFiles};
use crate::protocol::{
    ErrorBody, JobOutcome, OutputFile, UPSCALE_OUTPUT_FILE, UpscaleRunParams, UpscaleRunResult, UpscaleStats, UpscaledImage, codes,
    upscale_not_wired,
};
use crate::transcribe::JobSink;

/// 一个已加载的本地放大模型。与文生图的引擎一样持有设备句柄，不是 `Send`。
pub trait UpscaleEngine {
    /// 模型族（`components.upscale.family`）。
    fn family(&self) -> &'static str;

    /// 这只模型做不做得到这个请求（倍数、档位、尺寸）；做不到是 `MODEL_UNSUPPORTED`。不碰设备。
    fn check(&self, request: &UpscaleRequest) -> Result<(), ErrorBody>;

    /// 放大一张。`cancel` 返回真时实现返回 [`Cancelled`]。输出只有 RGB（透明通道是 255）。
    fn upscale(&mut self, request: &UpscaleRequest, progress: &mut dyn FnMut(TileProgress), cancel: &dyn Fn() -> bool) -> Result<RawImage>;
}

/// Kandinsky ImageSR：一只块模型（MLX 或 candle）加它的 DiT 配置。
pub struct Kandinsky<M> {
    model: M,
    config: DitConfig,
}

impl<M: TileModel> Kandinsky<M> {
    pub fn new(model: M, config: DitConfig) -> Self {
        Self { model, config }
    }
}

impl<M: TileModel> UpscaleEngine for Kandinsky<M> {
    fn family(&self) -> &'static str {
        FAMILY_KANDINSKY_IMAGE_SR
    }

    fn check(&self, request: &UpscaleRequest) -> Result<(), ErrorBody> {
        kandinsky_sr::check_request(&self.config, request).map(|_| ()).map_err(|rule| {
            ErrorBody::new(
                codes::MODEL_UNSUPPORTED,
                format!("{FAMILY_KANDINSKY_IMAGE_SR} cannot do this upscale: {rule}"),
            )
            .with_details(json!({
                "family": FAMILY_KANDINSKY_IMAGE_SR,
                "reason": "unsupported-request",
                "factor": request.factor,
                "creativity": request.creativity,
                "width": request.image.width,
                "height": request.image.height,
            }))
        })
    }

    fn upscale(&mut self, request: &UpscaleRequest, progress: &mut dyn FnMut(TileProgress), cancel: &dyn Fn() -> bool) -> Result<RawImage> {
        kandinsky_sr::upscale(&mut self.model, &self.config, request, progress, cancel)
    }
}

/// 本构建认识的放大 family（`components.upscale.family`）。
pub const UPSCALE_FAMILIES: [&str; 1] = [FAMILY_KANDINSKY_IMAGE_SR];

/// 这个 family 在这个构建里能不能加载：MLX（Apple Silicon）或 candle（任何平台）编进来了就能。
pub fn family_available(family: &str) -> bool {
    family == FAMILY_KANDINSKY_IMAGE_SR
        && cfg!(any(
            all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"),
            feature = "backend-candle"
        ))
}

/// 这个构建能加载的放大 family。`worker.hello` 的 `upscaleFamilies` 就是它；非空时才声明 `upscale` 能力（协议规范 §2.1）。
pub fn available_families() -> Vec<&'static str> {
    UPSCALE_FAMILIES.into_iter().filter(|family| family_available(family)).collect()
}

/// 加载一只 MLX 引擎（candle 后端另用 [`kandinsky_sr::candle::KandinskySr::load`]，带上设备）。DiT 与 VAE 常驻到卸载。
pub fn load(files: &VerifiedFiles) -> Result<Box<dyn UpscaleEngine>> {
    if !family_available(&files.family) {
        return Err(upscale_not_wired(Some(&files.family)).into());
    }
    load_available(files)
}

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
fn load_available(files: &VerifiedFiles) -> Result<Box<dyn UpscaleEngine>> {
    let model = kandinsky_sr::KandinskySr::load(files)?;
    let config = model.config().clone();
    Ok(Box::new(Kandinsky::new(model, config)))
}

#[cfg(not(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64")))]
fn load_available(files: &VerifiedFiles) -> Result<Box<dyn UpscaleEngine>> {
    Err(upscale_not_wired(Some(&files.family)).into())
}

/// 跑一个放大任务。返回的错误就是该请求的错误响应。
pub fn run(
    engine: &mut dyn UpscaleEngine,
    params: &UpscaleRunParams,
    cancel: &AtomicBool,
    sink: &mut dyn JobSink,
) -> Result<UpscaleRunResult, ErrorBody> {
    params.validate()?;
    let staging = Path::new(&params.staging);
    if !staging.is_dir() {
        return Err(ErrorBody::invalid_params("staging must be an existing absolute directory"));
    }
    let options = &params.options;
    let source = decode_image(Path::new(&options.image.file)).map_err(|error| {
        eprintln!("[model-worker] upscale input unreadable: {error:#}");
        ErrorBody::new(codes::INPUT_UNREADABLE, "the input image could not be read").with_details(json!({ "input": "image", "index": 0 }))
    })?;
    let request = UpscaleRequest {
        image: source,
        factor: options.factor,
        creativity: options.creativity,
    };
    engine.check(&request)?;
    let job_id = params.job_id.as_str();
    let mut stats = UpscaleStats::default();
    let cancelled = |stats: UpscaleStats| UpscaleRunResult {
        outcome: JobOutcome::Cancelled,
        output: None,
        image: None,
        stats,
    };
    if cancel.load(Ordering::SeqCst) {
        return Ok(cancelled(stats));
    }

    let family = engine.family();
    let started = Instant::now();
    phase(sink, job_id, "upscaling");
    let upscaled = {
        let mut on_progress = |progress: TileProgress| {
            stats.tiles = progress.total;
            sink.event(
                "job.progress",
                json!({ "jobId": job_id, "phase": "upscaling", "done": progress.done, "total": progress.total, "unit": "tiles" }),
            );
        };
        let stop = || cancel.load(Ordering::SeqCst);
        engine.upscale(&request, &mut on_progress, &stop)
    };
    stats.upscale_ms = started.elapsed().as_millis() as u64;
    let mut image = match upscaled {
        _ if cancel.load(Ordering::SeqCst) => return Ok(cancelled(stats)),
        Err(error) if error.is::<Cancelled>() => return Ok(cancelled(stats)),
        Ok(image) => image,
        Err(error) => return Err(inference_failed(family, &error)),
    };
    let expected = (request.image.width * request.factor, request.image.height * request.factor);
    if (image.width, image.height) != expected {
        eprintln!(
            "[model-worker] {family} produced {}x{} for {}x{} at x{}",
            image.width, image.height, request.image.width, request.image.height, request.factor
        );
        return Err(
            ErrorBody::new(codes::INFERENCE_FAILED, "the model produced an image of the wrong size")
                .with_details(json!({ "family": family, "reason": "size-mismatch" })),
        );
    }

    let started = Instant::now();
    phase(sink, job_id, "encoding");
    merge_alpha(&request.image, &mut image);
    let bytes = png::encode_rgba(&image).map_err(|error| inference_failed(family, &error))?;
    let output = write_output(staging, &bytes).map_err(|error| {
        eprintln!("[model-worker] writing {UPSCALE_OUTPUT_FILE} failed: {error}");
        ErrorBody::new(codes::INFERENCE_FAILED, format!("could not write {UPSCALE_OUTPUT_FILE}"))
            .with_details(json!({ "reason": "write-failed" }))
    })?;
    stats.encode_ms = started.elapsed().as_millis() as u64;
    Ok(UpscaleRunResult {
        outcome: JobOutcome::Completed,
        output: Some(output),
        image: Some(UpscaledImage {
            width: image.width,
            height: image.height,
            format: "png".into(),
        }),
        stats,
    })
}

/// 源图有不透明以外的像素时，把它的透明通道按 Lanczos 缩放到输出尺寸并回输出；全不透明时什么都不做。
fn merge_alpha(source: &RawImage, output: &mut RawImage) {
    if source.pixels.as_chunks::<4>().0.iter().all(|px| px[3] == 255) {
        return;
    }
    let alpha: Vec<u8> = source.pixels.as_chunks::<4>().0.iter().map(|px| px[3]).collect();
    let Some(plane) = image::GrayImage::from_raw(source.width, source.height, alpha) else {
        return;
    };
    let scaled = if (source.width, source.height) == (output.width, output.height) {
        plane
    } else {
        image::imageops::resize(&plane, output.width, output.height, image::imageops::FilterType::Lanczos3)
    };
    for (px, a) in output.pixels.as_chunks_mut::<4>().0.iter_mut().zip(scaled.as_raw()) {
        px[3] = *a;
    }
}

fn inference_failed(family: &str, error: &anyhow::Error) -> ErrorBody {
    if let Some(body) = error.downcast_ref::<ErrorBody>() {
        return body.clone();
    }
    eprintln!("[model-worker] {family} upscale failed: {error:#}");
    ErrorBody::new(codes::INFERENCE_FAILED, format!("{family} upscale failed"))
        .with_details(json!({ "family": family, "reason": "upscale-failed" }))
}

/// `upscaled.png`：先写临时文件再重命名。
fn write_output(staging: &Path, bytes: &[u8]) -> std::io::Result<OutputFile> {
    let path = staging.join(UPSCALE_OUTPUT_FILE);
    let temporary = staging.join(format!("{UPSCALE_OUTPUT_FILE}.tmp"));
    {
        let mut file = File::create(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    std::fs::rename(&temporary, &path)?;
    Ok(OutputFile {
        path: path.to_string_lossy().into_owned(),
        sha256: sha256_hex(bytes),
        byte_length: bytes.len() as u64,
    })
}

fn phase(sink: &mut dyn JobSink, job_id: &str, phase: &str) {
    sink.event("job.phase", json!({ "jobId": job_id, "phase": phase }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{Capability, IMAGE_OUTPUT_CONTRACT, ImageInput, UpscaleOptions};
    use serde_json::Value;

    /// 假块模型：原样返回 bicubic 之后的块，所以输出就是源图的 bicubic 放大。
    struct Identity {
        cancel_after: Option<(usize, &'static AtomicBool)>,
        calls: usize,
    }

    impl TileModel for Identity {
        fn infer(&mut self, tile: &[f32], _index: usize, _t: f32, _cancel: &dyn Fn() -> bool) -> Result<Vec<f32>> {
            self.calls += 1;
            if let Some((after, flag)) = self.cancel_after
                && self.calls >= after
            {
                flag.store(true, Ordering::SeqCst);
            }
            Ok(tile.to_vec())
        }
    }

    fn config() -> DitConfig {
        serde_json::from_value(json!({
            "in_visual_dim": 16, "out_visual_dim": 16, "model_dim": 64, "ff_dim": 128, "num_visual_blocks": 1,
            "axes_dims": [8, 12, 12], "patch_size": [1, 2, 2], "time_dim": 32, "baked_latent_size": 128,
            "baked_visual_modulation": true,
            "baked_timesteps": [0.005, 0.01, 0.015, 0.02, 0.025, 0.035, 0.05, 0.07, 0.086, 0.1, 0.118, 0.134, 0.15, 0.17, 0.18,
                0.1885, 0.207, 0.21, 0.2255, 0.244, 0.27, 0.278, 0.3, 0.312, 0.346, 0.38]
        }))
        .unwrap()
    }

    struct Events(Vec<(String, Value)>);

    impl JobSink for Events {
        fn event(&mut self, name: &str, params: Value) {
            self.0.push((name.into(), params));
        }
    }

    fn write_png(dir: &Path, width: u32, height: u32, alpha: u8) -> String {
        let pixels: Vec<u8> = (0..width * height).flat_map(|i| [(i % 251) as u8, 90, 160, alpha]).collect();
        let bytes = png::encode_rgba(&RawImage { width, height, pixels }).unwrap();
        let path = dir.join("in.png");
        std::fs::write(&path, bytes).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn params(dir: &Path, file: String, factor: u32) -> UpscaleRunParams {
        UpscaleRunParams {
            job_id: "job_1".into(),
            run_generation: 1,
            capability: Capability::Upscale,
            options: UpscaleOptions {
                image: ImageInput { file },
                factor,
                creativity: 4,
            },
            staging: dir.to_string_lossy().into_owned(),
            output_contract: IMAGE_OUTPUT_CONTRACT.into(),
        }
    }

    fn engine(cancel_after: Option<(usize, &'static AtomicBool)>) -> Kandinsky<Identity> {
        Kandinsky::new(Identity { cancel_after, calls: 0 }, config())
    }

    #[test]
    fn upscales_tile_by_tile_and_writes_the_png() {
        let dir = tempfile::tempdir().unwrap();
        let file = write_png(dir.path(), 300, 200, 255);
        let mut events = Events(Vec::new());
        let result = run(
            &mut engine(None),
            &params(dir.path(), file, 4),
            &AtomicBool::new(false),
            &mut events,
        )
        .unwrap();
        assert_eq!(result.outcome, JobOutcome::Completed);
        assert_eq!(result.image.as_ref().map(|i| (i.width, i.height)), Some((1200, 800)));
        let output = result.output.unwrap();
        assert!(output.path.ends_with(UPSCALE_OUTPUT_FILE));
        let written = decode_image(Path::new(&output.path)).unwrap();
        assert_eq!((written.width, written.height), (1200, 800));
        assert!(written.pixels.as_chunks::<4>().0.iter().all(|px| px[3] == 255));

        let phases: Vec<_> = events
            .0
            .iter()
            .filter(|(n, _)| n == "job.phase")
            .map(|(_, p)| p["phase"].clone())
            .collect();
        assert_eq!(phases, [json!("upscaling"), json!("encoding")]);
        let progress: Vec<_> = events
            .0
            .iter()
            .filter(|(n, _)| n == "job.progress")
            .map(|(_, p)| p.clone())
            .collect();
        let total = progress[0]["total"].as_u64().unwrap();
        assert_eq!(result.stats.tiles as u64, total);
        assert_eq!(progress[0]["done"], 0);
        assert_eq!(progress.last().unwrap()["done"].as_u64(), Some(total));
        assert!(progress.iter().all(|p| p["unit"] == "tiles" && p["phase"] == "upscaling"));
    }

    #[test]
    fn keeps_transparency_and_same_size() {
        let dir = tempfile::tempdir().unwrap();
        let file = write_png(dir.path(), 120, 80, 128);
        let result = run(
            &mut engine(None),
            &params(dir.path(), file, 1),
            &AtomicBool::new(false),
            &mut Events(Vec::new()),
        )
        .unwrap();
        let written = decode_image(Path::new(&result.output.unwrap().path)).unwrap();
        assert_eq!((written.width, written.height), (120, 80));
        assert!(written.pixels.as_chunks::<4>().0.iter().all(|px| px[3] == 128));
    }

    #[test]
    fn rejects_what_the_model_cannot_do() {
        let dir = tempfile::tempdir().unwrap();
        let file = write_png(dir.path(), 64, 64, 255);
        let error = run(
            &mut engine(None),
            &params(dir.path(), file.clone(), 3),
            &AtomicBool::new(false),
            &mut Events(Vec::new()),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::MODEL_UNSUPPORTED);
        assert_eq!(error.details.unwrap()["reason"], "unsupported-request");

        let mut creative = params(dir.path(), file, 2);
        creative.options.creativity = 9;
        let error = run(&mut engine(None), &creative, &AtomicBool::new(false), &mut Events(Vec::new())).unwrap_err();
        assert_eq!(error.code, codes::MODEL_UNSUPPORTED);

        let missing = params(dir.path(), dir.path().join("missing.png").to_string_lossy().into_owned(), 2);
        let error = run(&mut engine(None), &missing, &AtomicBool::new(false), &mut Events(Vec::new())).unwrap_err();
        assert_eq!(error.code, codes::INPUT_UNREADABLE);
        assert!(!error.message.contains("missing.png"));
    }

    #[test]
    fn cancels_between_tiles_without_output() {
        static CANCEL: AtomicBool = AtomicBool::new(false);
        let dir = tempfile::tempdir().unwrap();
        let file = write_png(dir.path(), 600, 400, 255);
        let result = run(
            &mut engine(Some((1, &CANCEL))),
            &params(dir.path(), file, 4),
            &CANCEL,
            &mut Events(Vec::new()),
        )
        .unwrap();
        assert_eq!(result.outcome, JobOutcome::Cancelled);
        assert!(result.output.is_none());
        assert!(!dir.path().join(UPSCALE_OUTPUT_FILE).exists());
    }
}
