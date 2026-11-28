//! Qwen-Image-2.1 的 candle 引擎（CPU，`cuda` feature 时 NVIDIA CUDA），移植自 v2 `bcut-image-local::candle`。
//!
//! 直接读装好的 MLX 仿射量化 safetensors（4-bit 或 8-bit，与 MLX 路径同一个模型包仓库），不要第二份 checkpoint：三段顺序运行、绝不同时
//! 驻留，文本编码器逐层、DiT 逐层（每一步都重新反量化这一层的矩阵）、VAE 逐个卷积从映射的文件里读，用完即丢。计算精度
//! 按设备：CPU 上 f32，CUDA 上 bf16（v2 同）。初始噪声在主机上用 ChaCha20 按 seed 抽（candle 的 CPU 设备不能设种子，
//! 也不该动进程级的 CUDA 随机数），所以同一 seed 在 candle 与 MLX 上出的不是同一张图，同一后端、同一设备上逐字节复现。
//!
//! 与 v2 不同的只有边界：文件经 [`VerifiedFiles`] 按清单取出（缺文件 `MODEL_NOT_INSTALLED`），分词用与 MLX 路径共用的
//! [`super::prompt::Prompter`]，取消与进度走 [`crate::image`] 的 [`Cancelled`] 与 [`ImageProgress`]。v2 只在
//! Windows / Linux x86_64 上编译这条路；这里随 `backend-candle` 在任何平台编译（是否列出 candle 模型包由 Runtime 按平台
//! 决定），开发机上也能用真实权重跑它的测试。

mod dit;
mod text_encoder;
pub(crate) mod vae;
pub(crate) mod weights;

use std::path::{Path, PathBuf};
use std::time::Instant;

use anyhow::{Result, anyhow, bail};
use candle_core::{DType, Device, Tensor};
use rand_chacha::ChaCha20Rng;
use rand_chacha::rand_core::SeedableRng;
use rand_distr::{Distribution, StandardNormal};
use serde_json::{Value, json};

use super::prompt::Prompter;
use super::scheduler::Schedule;
use crate::backend::candle::{annotate_out_of_memory, cuda_memory};
use crate::bundle::{FAMILY_QWEN_IMAGE, VerifiedFiles};
use crate::image::{Cancelled, ImageEngine, ImageProgress, ImageRequest, RawImage};
use crate::protocol::{ErrorBody, codes};

/// DiT 每层按多少个图像 token 分块算 q 与输出（v2 同值）。
const DIT_CHUNK: usize = 1024;

/// 按清单取出的文件。
struct Files {
    text_encoder: Vec<PathBuf>,
    transformer: Vec<PathBuf>,
    vae: Vec<PathBuf>,
    vae_config: PathBuf,
}

fn refs(paths: &[PathBuf]) -> Vec<&Path> {
    paths.iter().map(PathBuf::as_path).collect()
}

fn owned(files: Vec<&Path>) -> Vec<PathBuf> {
    files.into_iter().map(PathBuf::from).collect()
}

/// Qwen-Image-2.1 的 candle 引擎。加载时不读权重：三段权重在每次生成里按阶段打开、用完即丢。
pub struct QwenImage {
    device: Device,
    files: Files,
    prompter: Prompter,
    scheduler: Schedule,
}

fn seeded_noise(seed: u64, count: usize) -> Vec<f32> {
    let mut rng = ChaCha20Rng::seed_from_u64(seed);
    (0..count).map(|_| StandardNormal.sample(&mut rng)).collect()
}

/// `[1,H,W,4]`、范围 [-1,1] 的 VAE 输出 → 8 位 RGBA。
fn to_rgba(image: &Tensor) -> Result<RawImage> {
    let (batch, height, width, channels) = image.dims4()?;
    if batch != 1 || channels != 4 {
        bail!("VAE 输出需要 [1,H,W,4] RGBA 布局");
    }
    let pixels = image
        .to_dtype(DType::F32)?
        .flatten_all()?
        .to_vec1::<f32>()?
        .into_iter()
        .map(|value| {
            if !value.is_finite() {
                bail!("VAE 输出包含非有限像素值");
            }
            Ok(((value + 1.0) * 127.5).clamp(0.0, 255.0).round() as u8)
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(RawImage {
        width: width as u32,
        height: height as u32,
        pixels,
    })
}

/// 量化声明（有就核对）：MLX affine、每组 64、4 或 8 位。mlx-serve 的包把量化写在仓库根的 `config.json`（不下载），组件配置里
/// 没有这一段；那时位宽与分组由 [`weights::ShardedWeights::linear`] 按打包形状推出。
fn verify_quantization(config: &Value, what: &str) -> Result<()> {
    let quant = &config["quantization"];
    if quant.is_null() {
        return Ok(());
    }
    if !matches!(quant["bits"].as_u64(), Some(4 | 8)) || quant["group_size"] != 64 || quant["mode"] != "affine" {
        bail!("需要 MLX affine 4-bit 或 8-bit {what} 权重");
    }
    Ok(())
}

/// 核对三份配置是 Qwen-Image-2.1 的 MLX affine 量化包（4-bit 或 8-bit；v2 只认 4-bit）：candle 的实现按这些形状写死。
/// mlx-community 的包在组件配置里写 `mlx_format` 与量化，mlx-serve 的包不写；两种都收。
fn verify_model_config(model_index: &Value, transformer: &Value, text: &Value) -> Result<()> {
    let expected = [
        ("_class_name", json!("QwenImage21Transformer2DModel")),
        ("attention_head_dim", json!(128)),
        ("context_in_dim", json!(4096)),
        ("in_channels", json!(64)),
        ("num_attention_heads", json!(32)),
        ("num_layers", json!(32)),
        ("out_channels", json!(64)),
        ("patch_size", json!(1)),
    ];
    if model_index["_class_name"] != "QwenImage21Pipeline" {
        bail!("需要 QwenImage21Pipeline 模型包");
    }
    for (key, value) in expected {
        if transformer[key] != value {
            bail!("transformer/config.json 的 {key} 与 Qwen-Image-2.1 MLX 权重不符");
        }
    }
    for (config, what) in [(transformer, "transformer"), (text, "Qwen3-VL 文本")] {
        if !matches!(config.get("mlx_format"), None | Some(Value::Bool(true))) {
            bail!("需要 MLX 格式的 {what} 权重");
        }
        verify_quantization(config, what)?;
    }
    let text_config = &text["text_config"];
    let text_expected = [
        ("hidden_size", json!(4096)),
        ("intermediate_size", json!(12288)),
        ("num_hidden_layers", json!(36)),
        ("num_attention_heads", json!(32)),
        ("num_key_value_heads", json!(8)),
        ("head_dim", json!(128)),
        ("rope_theta", json!(5_000_000)),
    ];
    for (key, value) in text_expected {
        if text_config[key] != value {
            bail!("text_encoder/config.json 的 {key} 与 Qwen3-VL 文本模型不符");
        }
    }
    Ok(())
}

fn check(cancel: &dyn Fn() -> bool) -> Result<()> {
    if cancel() {
        return Err(Cancelled.into());
    }
    Ok(())
}

impl QwenImage {
    /// 先核对清单（缺文件是 `MODEL_NOT_INSTALLED`），再核对配置（不是这只模型的 MLX 量化包是 `MODEL_UNSUPPORTED`），
    /// 最后读分词表与调度器配置。`device` 由后端按模型包的 `device` 定好。
    pub fn load(files: &VerifiedFiles, device: Device) -> Result<Self> {
        let tokenizer = files.require("processor/tokenizer.json")?.to_path_buf();
        let scheduler = files.require("scheduler/scheduler_config.json")?.to_path_buf();
        let configs = [
            files.require("model_index.json")?,
            files.require("transformer/config.json")?,
            files.require("text_encoder/config.json")?,
        ];
        let paths = Files {
            text_encoder: owned(files.require_extension_in("text_encoder", "safetensors")?),
            transformer: owned(files.require_extension_in("transformer", "safetensors")?),
            vae: owned(files.require_extension_in("vae", "safetensors")?),
            vae_config: files.require("vae/config.json")?.to_path_buf(),
        };
        let unreadable = |what: &str, e: anyhow::Error| {
            ErrorBody::new(codes::MODEL_NOT_INSTALLED, format!("{what} 读不出来：{e:#}"))
                .with_details(json!({ "component": "image", "reason": "unreadable" }))
        };
        let mut values = Vec::with_capacity(configs.len());
        for path in configs {
            let value = std::fs::read(path)
                .map_err(anyhow::Error::from)
                .and_then(|bytes| Ok(serde_json::from_slice::<Value>(&bytes)?))
                .map_err(|e| unreadable(&path.display().to_string(), e))?;
            values.push(value);
        }
        verify_model_config(&values[0], &values[1], &values[2]).map_err(|e| {
            ErrorBody::new(codes::MODEL_UNSUPPORTED, format!("{e:#}"))
                .with_details(json!({ "component": "image", "reason": "unsupported-config" }))
        })?;
        let prompter = Prompter::load(&tokenizer).map_err(|e| unreadable("processor/tokenizer.json", e))?;
        let scheduler = Schedule::load(&scheduler, Some(configs[0]))
            .map_err(|e| unreadable("scheduler/scheduler_config.json / model_index.json", e))?;
        Ok(Self {
            device,
            files: paths,
            prompter,
            scheduler,
        })
    }

    /// 计算精度：CUDA 上 bf16，CPU 上 f32（v2 同）。
    fn compute_dtype(&self) -> DType {
        if self.device.is_cuda() { DType::BF16 } else { DType::F32 }
    }

    fn run(&self, request: &ImageRequest, progress: &mut dyn FnMut(ImageProgress), cancel: &dyn Fn() -> bool) -> Result<RawImage> {
        let total = Instant::now();
        let (gh, gw) = (request.height as usize / 16, request.width as usize / 16);
        let steps = request.steps as usize;
        let compute = self.compute_dtype();
        check(cancel)?;

        // 1. 文本编码
        progress(ImageProgress::EncodingPrompt);
        let t0 = Instant::now();
        let condition = text_encoder::encode(
            &refs(&self.files.text_encoder),
            &self.prompter,
            &request.prompt,
            &self.device,
            compute,
            cancel,
        )?;
        if super::timing() {
            self.device.synchronize()?;
        }
        trace!("[text] {:?}，{:.1}s", condition.dims(), t0.elapsed().as_secs_f64());
        mem("after text", &self.device);
        check(cancel)?;

        // 2. DiT 去噪。CUDA 上打包的 DiT 权重按当前空闲的显存减去这一步的工作量留在显卡上（先同步，放掉文本编码器的显存）。
        let t1 = Instant::now();
        self.device.synchronize()?;
        let working = dit::working_bytes(gh * gw, condition.dim(1)?, DIT_CHUNK, compute);
        let budget = dit::resident_budget(cuda_memory(&self.device).map(|(free, _)| free), working);
        let dit = dit::Dit::load(&refs(&self.files.transformer), &self.device, compute, budget)?;
        let mut cache = dit.prepare_text(&condition, gh, gw)?;
        let sigmas = self.scheduler.sigmas(steps, gh * gw);
        let noise = seeded_noise(request.seed, gh * gw * vae::Z_DIM);
        let mut latent = Tensor::from_vec(noise, (1, gh * gw, vae::Z_DIM), &self.device)?;
        trace!(
            "[dit] 准备 {:.1}s（{compute:?}，常驻预算 {:.2} GB）",
            t1.elapsed().as_secs_f64(),
            budget as f64 / 1e9
        );
        progress(ImageProgress::Denoising {
            done: 0,
            total: request.steps,
        });
        for step in 0..steps {
            check(cancel)?;
            let ts = Instant::now();
            let velocity = dit.step(&mut cache, &latent, sigmas[step], gh, gw, DIT_CHUNK, cancel)?;
            let delta = sigmas[step + 1] - sigmas[step];
            latent = latent.broadcast_add(&(velocity * delta)?)?;
            if super::timing() {
                // GPU 上的算子是异步的：计时要等这一步真正算完。
                self.device.synchronize()?;
            }
            trace!(
                "[dit] step {}/{steps} sigma {:.4} {:.2}s",
                step + 1,
                sigmas[step],
                ts.elapsed().as_secs_f64()
            );
            progress(ImageProgress::Denoising {
                done: step as u32 + 1,
                total: request.steps,
            });
        }
        trace!("[dit] 常驻权重 {:.2} GB", dit.resident_bytes() as f64 / 1e9);
        mem("dit done", &self.device);
        drop((condition, cache, dit));
        check(cancel)?;

        // 3. VAE 解码
        progress(ImageProgress::Decoding);
        let t2 = Instant::now();
        let decoder = vae::Decoder::load(&refs(&self.files.vae), &self.files.vae_config, &self.device, compute)?;
        let image = decoder.decode(&latent.reshape((1, gh, gw, vae::Z_DIM))?, cancel)?;
        let image = to_rgba(&image)?;
        trace!("[vae] 解码 {:.1}s", t2.elapsed().as_secs_f64());
        mem("vae done", &self.device);
        trace!(
            "{}x{} {steps} steps seed {}（总计 {:.1}s）",
            request.width,
            request.height,
            request.seed,
            total.elapsed().as_secs_f64()
        );
        Ok(image)
    }
}

impl ImageEngine for QwenImage {
    fn family(&self) -> &'static str {
        FAMILY_QWEN_IMAGE
    }

    fn default_steps(&self) -> u32 {
        self.scheduler.default_steps(super::DEFAULT_STEPS)
    }

    fn check_size(&self, width: u32, height: u32) -> Result<(), ErrorBody> {
        super::check_size(width, height)
    }

    fn generate(&mut self, request: &ImageRequest, progress: &mut dyn FnMut(ImageProgress), cancel: &dyn Fn() -> bool) -> Result<RawImage> {
        super::check_size(request.width, request.height)?;
        if request.steps == 0 {
            return Err(ErrorBody::invalid_params("steps 至少 1").into());
        }
        self.scheduler.check_steps(request.steps)?;
        let image = self.run(request, progress, cancel).map_err(|error| {
            if error.is::<Cancelled>() {
                error
            } else {
                annotate_out_of_memory(error)
            }
        })?;
        if (image.width, image.height) != (request.width, request.height) {
            return Err(anyhow!(
                "解码尺寸 {}x{} 与请求 {}x{} 不符",
                image.width,
                image.height,
                request.width,
                request.height
            ));
        }
        Ok(image)
    }
}

/// 计时开关打开时打一行进程内存：常驻（含映射进来的权重文件页，可回收）与它的峰值；macOS 上另报 phys_footprint
/// （不含干净的文件页，是真正和别的进程抢内存的量）；CUDA 上另报整卡已用的显存（含别的进程）。
fn mem(tag: &str, device: &Device) {
    if !super::timing() {
        return;
    }
    let gb = |v: Option<u64>| v.map_or_else(|| "?".to_owned(), |v| format!("{:.2} GB", v as f64 / 1e9));
    let (footprint, footprint_max) = footprint();
    let gpu = cuda_memory(device).map(|(free, total)| (total - free) as u64);
    eprintln!(
        "[mem] {tag}: 常驻峰值 {}｜footprint {}，进程最大 {}｜显存已用 {}",
        gb(peak_resident_bytes()),
        gb(footprint),
        gb(footprint_max),
        gb(gpu)
    );
}

/// 进程的常驻峰值（字节）。`ru_maxrss` 在 macOS 上是字节，在 Linux 上是 KiB。
#[cfg(unix)]
fn peak_resident_bytes() -> Option<u64> {
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    // SAFETY: `usage` 是按 C 布局的输出缓冲区。
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) } != 0 {
        return None;
    }
    let raw = u64::try_from(usage.ru_maxrss).ok()?;
    Some(if cfg!(target_os = "macos") { raw } else { raw * 1024 })
}

#[cfg(not(unix))]
fn peak_resident_bytes() -> Option<u64> {
    None
}

/// 进程当前与生命周期最大的 phys_footprint（只有 macOS）。
#[cfg(target_os = "macos")]
fn footprint() -> (Option<u64>, Option<u64>) {
    // SAFETY: rusage_info_v4 是纯数据结构，零初始化合法；proc_pid_rusage 按 flavor 写满它。
    unsafe {
        let mut info: libc::rusage_info_v4 = std::mem::zeroed();
        let rc = libc::proc_pid_rusage(
            libc::getpid(),
            libc::RUSAGE_INFO_V4,
            (&mut info as *mut libc::rusage_info_v4).cast(),
        );
        if rc != 0 {
            return (None, None);
        }
        (Some(info.ri_phys_footprint), Some(info.ri_lifetime_max_phys_footprint))
    }
}

#[cfg(not(target_os = "macos"))]
fn footprint() -> (Option<u64>, Option<u64>) {
    (None, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bundle::{FileEntry, ModelFiles};

    #[test]
    fn latent_noise_is_seeded_without_device_rng() {
        let a = seeded_noise(42, 256);
        assert_eq!(a, seeded_noise(42, 256));
        assert_ne!(a, seeded_noise(43, 256));
        assert!(a.iter().all(|value| value.is_finite()));
    }

    #[test]
    fn rgba_conversion_keeps_alpha_as_fourth_channel() {
        let image = Tensor::from_vec(vec![-1.0_f32, 0.0, 1.0, 1.0], (1, 1, 1, 4), &Device::Cpu).unwrap();
        let raw = to_rgba(&image).unwrap();
        assert_eq!((raw.width, raw.height), (1, 1));
        assert_eq!(raw.pixels, vec![0, 128, 255, 255]);
        let invalid = Tensor::from_vec(vec![0.0_f32, 0.0, 0.0, f32::NAN], (1, 1, 1, 4), &Device::Cpu).unwrap();
        assert!(to_rgba(&invalid).is_err());
    }

    /// 只放几份小文件的 `image` 组件（不含权重）。
    fn component(dir: &Path, files: &[(&str, &[u8])]) -> VerifiedFiles {
        let mut entries = Vec::new();
        for (path, body) in files {
            let full = dir.join(path);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(&full, body).unwrap();
            entries.push(FileEntry {
                path: (*path).into(),
                sha256: "0".repeat(64),
                byte_length: body.len() as u64,
            });
        }
        ModelFiles {
            family: FAMILY_QWEN_IMAGE.into(),
            revision: "r".into(),
            dir: dir.to_string_lossy().into_owned(),
            files: entries,
        }
        .verify("image")
        .unwrap()
    }

    fn load_error(files: &VerifiedFiles) -> ErrorBody {
        match QwenImage::load(files, Device::Cpu) {
            Ok(_) => panic!("不该加载成功"),
            Err(error) => error.downcast_ref::<ErrorBody>().expect("ErrorBody").clone(),
        }
    }

    #[test]
    fn load_reports_files_missing_from_the_manifest_as_not_installed() {
        let dir = tempfile::tempdir().unwrap();
        let files = component(dir.path(), &[("processor/tokenizer.json", b"{}")]);
        let error = load_error(&files);
        assert_eq!(error.code, codes::MODEL_NOT_INSTALLED);
        assert!(error.message.contains("scheduler/scheduler_config.json"), "{}", error.message);
    }

    #[test]
    fn load_rejects_a_bundle_that_is_not_the_mlx_layout() {
        let dir = tempfile::tempdir().unwrap();
        let files = component(
            dir.path(),
            &[
                ("processor/tokenizer.json", b"{}"),
                ("scheduler/scheduler_config.json", b"{}"),
                ("model_index.json", br#"{"_class_name":"QwenImagePipeline"}"#),
                ("transformer/config.json", b"{}"),
                ("text_encoder/config.json", b"{}"),
                ("text_encoder/model.safetensors", b"x"),
                ("transformer/model.safetensors", b"x"),
                ("vae/model.safetensors", b"x"),
                ("vae/config.json", b"{}"),
            ],
        );
        let error = load_error(&files);
        assert_eq!(error.code, codes::MODEL_UNSUPPORTED);
        assert_eq!(error.details.unwrap()["reason"], "unsupported-config");
    }

    #[test]
    fn config_check_accepts_the_published_layout() {
        let model_index = json!({ "_class_name": "QwenImage21Pipeline" });
        let transformer = json!({
            "_class_name": "QwenImage21Transformer2DModel",
            "attention_head_dim": 128,
            "context_in_dim": 4096,
            "in_channels": 64,
            "num_attention_heads": 32,
            "num_layers": 32,
            "out_channels": 64,
            "patch_size": 1,
            "mlx_format": true,
            "quantization": { "bits": 4, "group_size": 64, "mode": "affine" },
        });
        let text = json!({
            "mlx_format": true,
            "quantization": { "bits": 4, "group_size": 64, "mode": "affine" },
            "text_config": {
                "hidden_size": 4096,
                "intermediate_size": 12288,
                "num_hidden_layers": 36,
                "num_attention_heads": 32,
                "num_key_value_heads": 8,
                "head_dim": 128,
                "rope_theta": 5_000_000,
            },
        });
        verify_model_config(&model_index, &transformer, &text).unwrap();
        let mut eight_bit = transformer.clone();
        eight_bit["quantization"]["bits"] = json!(8);
        verify_model_config(&model_index, &eight_bit, &text).unwrap();
        let mut three_bit = transformer.clone();
        three_bit["quantization"]["bits"] = json!(3);
        assert!(verify_model_config(&model_index, &three_bit, &text).is_err());
        let mut not_mlx = text.clone();
        not_mlx["mlx_format"] = json!(false);
        assert!(verify_model_config(&model_index, &transformer, &not_mlx).is_err());
    }

    /// mlx-serve 的包（Turbo）：组件配置里没有 `mlx_format` 与量化，量化写在不下载的根 `config.json` 里。
    #[test]
    fn config_check_accepts_a_pack_without_component_quantization() {
        let model_index = json!({ "_class_name": "QwenImage21Pipeline", "sample_sigmas": [1.0, 0.5] });
        let transformer = json!({
            "_class_name": "QwenImage21Transformer2DModel",
            "attention_head_dim": 128,
            "context_in_dim": 4096,
            "in_channels": 64,
            "num_attention_heads": 32,
            "num_layers": 32,
            "out_channels": 64,
            "patch_size": 1,
        });
        let text = json!({
            "text_config": {
                "hidden_size": 4096,
                "intermediate_size": 12288,
                "num_hidden_layers": 36,
                "num_attention_heads": 32,
                "num_key_value_heads": 8,
                "head_dim": 128,
                "rope_theta": 5_000_000,
            },
        });
        verify_model_config(&model_index, &transformer, &text).unwrap();
        let mut wrong = transformer.clone();
        wrong["num_layers"] = json!(60);
        assert!(verify_model_config(&model_index, &wrong, &text).is_err());
    }

    /// 任意目录（不要求 `.bcut-manifest.json`）下的全部文件拼成 `image` 组件，供跑别的权重包（如 Turbo）。
    fn directory(dir: &Path) -> VerifiedFiles {
        fn walk(root: &Path, dir: &Path, out: &mut Vec<FileEntry>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(root, &path, out);
                } else if !path.file_name().unwrap().to_string_lossy().starts_with('.') {
                    out.push(FileEntry {
                        // 清单里的路径一律用 `/`（Windows 上 strip_prefix 出来的是 `\`）。
                        path: path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"),
                        sha256: String::new(),
                        byte_length: path.metadata().unwrap().len(),
                    });
                }
            }
        }
        let mut files = Vec::new();
        walk(dir, dir, &mut files);
        ModelFiles {
            family: FAMILY_QWEN_IMAGE.into(),
            revision: "local".into(),
            dir: dir.to_string_lossy().into_owned(),
            files,
        }
        .verify("image")
        .unwrap()
    }

    /// 按 `.bcut-manifest.json` 拼 `image` 组件（只读；不写安装记录）。
    fn installed(root: &Path) -> VerifiedFiles {
        let dir = root.join("mlx-community/Qwen-Image-2.1-MLX-4bit");
        let manifest: Value =
            serde_json::from_slice(&std::fs::read(dir.join(".bcut-manifest.json")).expect("read .bcut-manifest.json")).unwrap();
        let files = manifest["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|file| FileEntry {
                path: file["path"].as_str().unwrap().into(),
                sha256: file["sha256"].as_str().unwrap_or_default().into(),
                byte_length: file["size"].as_u64().unwrap(),
            })
            .collect();
        ModelFiles {
            family: FAMILY_QWEN_IMAGE.into(),
            revision: manifest["revision"].as_str().unwrap().into(),
            dir: dir.to_string_lossy().into_owned(),
            files,
        }
        .verify("image")
        .unwrap()
    }

    /// 真跑（要装好的权重；CPU 上几分钟）：在 candle 的默认设备上生成一张，核对尺寸、阶段与同一 seed 的复现。
    /// 量峰值时可以换尺寸与步数：`BAOCUT_TEST_IMAGE_EDGE=512`、`BAOCUT_TEST_IMAGE_STEPS=1`（峰值与步数无关；固定步数的包
    /// 只收它的步数，不给时 4-bit 包跑 2 步、固定步数的包跑它的步数）；`BAOCUT_TEST_IMAGE_REPEAT=0` 时不跑第二张。
    /// `BAOCUT_TEST_IMAGE_PACK=/path/to/pack` 换成任意目录下的权重包（如 Turbo），不读 `BAOCUT_TEST_MODELS_DIR`。
    /// `BCUT_IMAGE_TIMING=1` 打出各段耗时（GPU 上每段等算完再计）与内存（CUDA 上另报整卡已用的显存）。
    ///
    /// ```sh
    /// BAOCUT_TEST_MODELS_DIR=/path/to/models BCUT_IMAGE_TIMING=1 cargo test -p model-runtime --release \
    ///   --features backend-candle --lib -- --ignored candle_engine_generates --test-threads=1 --nocapture
    /// ```
    ///
    /// NVIDIA 上把 feature 换成 `--no-default-features --features cuda`（Windows 上在 MSVC 的环境里构建，nvcc 要 `cl.exe`；
    /// `CUDA_COMPUTE_CAP` 给本机显卡的，如 RTX 30 系的 86），`BAOCUT_TEST_IMAGE_EDGE=1024` 量 1K 档。
    #[test]
    #[ignore = "需要 BAOCUT_TEST_MODELS_DIR 下装好的 Qwen-Image-2.1（或 BAOCUT_TEST_IMAGE_PACK 指向的权重包）"]
    fn candle_engine_generates_and_reproduces_a_seed() {
        let files = match std::env::var_os("BAOCUT_TEST_IMAGE_PACK") {
            Some(pack) => directory(Path::new(&pack)),
            None => installed(Path::new(&std::env::var("BAOCUT_TEST_MODELS_DIR").expect("BAOCUT_TEST_MODELS_DIR"))),
        };
        let env = |name: &str, default: u32| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default);
        let edge = env("BAOCUT_TEST_IMAGE_EDGE", 256);
        let device = crate::backend::candle::default_device();
        let mut engine = QwenImage::load(&files, device).unwrap();
        let fixed = engine.scheduler.check_steps(2).is_err();
        let steps = env("BAOCUT_TEST_IMAGE_STEPS", if fixed { engine.default_steps() } else { 2 });
        let request = ImageRequest {
            prompt: "a red apple on a wooden table".into(),
            width: edge,
            height: edge,
            steps,
            seed: 7,
            inputs: crate::image::ImageInputs::None,
        };
        let mut phases = Vec::new();
        let started = Instant::now();
        let image = engine.generate(&request, &mut |p| phases.push(p), &|| false).unwrap();
        eprintln!("{edge}² {steps} 步：{:.1}s", started.elapsed().as_secs_f64());
        assert_eq!((image.width, image.height), (edge, edge));
        assert_eq!(image.pixels.len(), (edge * edge * 4) as usize);
        assert!(
            image.pixels.chunks_exact(4).any(|px| px[..3] != image.pixels[..3]),
            "不该是一种颜色"
        );
        assert_eq!(phases.first(), Some(&ImageProgress::EncodingPrompt));
        assert_eq!(phases.last(), Some(&ImageProgress::Decoding));
        assert!(phases.contains(&ImageProgress::Denoising { done: 0, total: steps }));
        assert!(phases.contains(&ImageProgress::Denoising { done: steps, total: steps }));
        if let Some(dir) = std::env::var_os("BAOCUT_TEST_OUTPUT_DIR") {
            let png = crate::image::png::encode_rgba(&image).unwrap();
            std::fs::write(Path::new(&dir).join(format!("qwen-image-candle-{edge}-{steps}-seed7.png")), png).unwrap();
        }
        if env("BAOCUT_TEST_IMAGE_REPEAT", 1) != 0 {
            let again = engine.generate(&request, &mut |_| {}, &|| false).unwrap();
            assert_eq!(again.pixels, image.pixels, "同一 seed、同一设备应出同一张图");
        }
    }
}
