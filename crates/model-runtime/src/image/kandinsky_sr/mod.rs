//! Kandinsky ImageSR 2.0（`kandinskylab/Kandinsky-ImageSR-2.0`，MIT；VAE 取自 FLUX.1-schnell，Apache-2.0）：一步流匹配的
//! 图片超分，×1（原尺寸增强）、×2、×4。移植自上游 `kandinsky_image_sr` 1.1.1 的 `KandinskyImageSRPipeline` 与
//! `KandinskyImageSRBakedTransformer3DModel`。
//!
//! 一次放大：输入补到至少一块 → 切成重叠 25% 的块 → 每块 bicubic 放到 1024² → FLUX VAE 编码（取均值，乘
//! `scaling_factor`，不减 `shift_factor`，同上游）→ DiT 预测一次速度 `v` → `z − t·v` → VAE 解码 → 按汉宁窗拼回 → 裁到
//! 原图乘倍数。`t` 由倍数与「创意」档（0–8，缺省 4）查表（[`timestep`]），越大越敢补细节、也越会改动文字。
//!
//! 权重用的是零文本条件已经烘进表里的版本（`zero_text_baked`）：文本编码器、时间嵌入的 MLP 与交叉注意力都不在，
//! 换成每层两张按时间步索引的表（调制 `visual_modulation_table`、交叉注意力的常量输出 `xattn_bias_table`）与一张
//! 时间嵌入表。上游 Python 只许这张表在 CUDA 上用；那只是它的检查，表本身与设备无关。
//!
//! - [`tiling`]：分块、bicubic、拼接（纯逻辑，两个后端共用）。
//! - MLX 后端（`dit`、`vae`、`engine`）只在 `backend-mlx` + macOS Apple Silicon 上编译；candle 后端（[`candle`]）随
//!   `backend-candle` 编译。两条路读同一个模型包。

pub mod tiling;

#[cfg(feature = "backend-candle")]
pub mod candle;

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod dit;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod engine;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod vae;

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
pub use engine::KandinskySr;

use anyhow::{Context, Result, bail};
use serde::Deserialize;
use std::path::Path;

use super::{Cancelled, RawImage};

/// 输出块的边长：DiT 只认 128² 的 latent（`baked_latent_size`），VAE 下采样 8 倍。
pub const TILE: usize = 1024;
/// 相邻块在输入上的重叠比例（上游缺省）。
pub const OVERLAP: f64 = 0.25;
/// 支持的倍数。
pub const FACTORS: [u32; 3] = [1, 2, 4];
/// 「创意」档的上限（含）与缺省。
pub const MAX_CREATIVITY: u8 = 8;
pub const DEFAULT_CREATIVITY: u8 = 4;
/// 输出每边的上限。上游实测过 2048 → 8192；拼接在主机内存里按输出像素累加（每像素 16 字节），8192² 约 1 GB。
pub const MAX_OUTPUT_EDGE: usize = 8192;
/// FLUX VAE 的 `scaling_factor`（上游只乘它，不减 `shift_factor`）。
pub const VAE_SCALING: f32 = 0.3611;

/// 上游 `CREATIVITY_TIMESTEPS`：每个倍数九档 `t`，第 4 档是缺省。
const CREATIVITY_TIMESTEPS: [(u32, [f32; 9]); 3] = [
    (1, [0.005, 0.015, 0.025, 0.035, 0.05, 0.07, 0.086, 0.10, 0.118]),
    (2, [0.07, 0.086, 0.118, 0.134, 0.15, 0.18, 0.21, 0.27, 0.30]),
    (4, [0.17, 0.1885, 0.207, 0.2255, 0.244, 0.278, 0.312, 0.346, 0.38]),
];

/// 这个倍数、这一档的 `t`；倍数不支持或档位越界是 `None`。
pub fn timestep(factor: u32, creativity: u8) -> Option<f32> {
    let (_, values) = CREATIVITY_TIMESTEPS.iter().find(|(f, _)| *f == factor)?;
    values.get(creativity as usize).copied()
}

/// `transformer/config.json` 里用得到的部分。
#[derive(Debug, Clone, Deserialize)]
pub struct DitConfig {
    pub in_visual_dim: usize,
    pub out_visual_dim: usize,
    pub time_dim: usize,
    pub patch_size: [usize; 3],
    pub model_dim: usize,
    pub ff_dim: usize,
    pub num_visual_blocks: usize,
    pub axes_dims: [usize; 3],
    pub baked_timesteps: Vec<f32>,
    pub baked_latent_size: usize,
    #[serde(default)]
    pub baked_visual_modulation: bool,
    #[serde(default)]
    pub visual_cond: bool,
}

impl DitConfig {
    pub fn read(path: &Path) -> Result<Self> {
        let bytes = std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
        let config: Self = serde_json::from_slice(&bytes).context("parse transformer config")?;
        if !config.baked_visual_modulation {
            bail!("only the baked-modulation ImageSR transformer is supported");
        }
        if config.visual_cond || config.patch_size != [1, 2, 2] || config.baked_latent_size * 8 != TILE {
            bail!("unsupported ImageSR transformer layout");
        }
        if !config.model_dim.is_multiple_of(config.head_dim()) {
            bail!("model_dim is not a multiple of the head size");
        }
        Ok(config)
    }

    pub fn head_dim(&self) -> usize {
        self.axes_dims.iter().sum()
    }

    pub fn heads(&self) -> usize {
        self.model_dim / self.head_dim()
    }

    /// `t` 在烘好的时间步表里的下标（差在 1e−6 以内算同一个，同上游）。
    pub fn timestep_index(&self, t: f32) -> Option<usize> {
        self.baked_timesteps.iter().position(|v| (v - t).abs() <= 1e-6)
    }
}

/// 3D RoPE 的 cos / sin 表（上游 `Kandinsky5RoPE3D`），行主序 `[grid_h · grid_w, head_dim / 2]`：每个 token 的
/// `head_dim / 2` 对按 (t, h, w) 三段排，t 只有位置 0；第 k 对的频率是 `10000^(−k / 段内对数)`。上游的表是 f32：
/// 位置乘频率在 f32 里算，再取 cos / sin。两个后端共用。
pub fn rope_tables(axes: [usize; 3], grid_h: usize, grid_w: usize) -> (Vec<f32>, Vec<f32>) {
    let freqs = |dim: usize| -> Vec<f32> {
        let half = dim / 2;
        (0..half)
            .map(|k| (-(10000f64.ln() as f32) * k as f32 / half as f32).exp())
            .collect()
    };
    let (ft, fh, fw) = (freqs(axes[0]), freqs(axes[1]), freqs(axes[2]));
    let pairs = ft.len() + fh.len() + fw.len();
    let mut cos = Vec::with_capacity(grid_h * grid_w * pairs);
    let mut sin = Vec::with_capacity(grid_h * grid_w * pairs);
    for y in 0..grid_h {
        for x in 0..grid_w {
            let args = ft
                .iter()
                .map(|_| 0.0f32)
                .chain(fh.iter().map(|f| y as f32 * f))
                .chain(fw.iter().map(|f| x as f32 * f));
            for a in args {
                cos.push(a.cos());
                sin.push(a.sin());
            }
        }
    }
    (cos, sin)
}

/// 一次放大请求。
#[derive(Debug, Clone, PartialEq)]
pub struct UpscaleRequest {
    pub image: RawImage,
    pub factor: u32,
    pub creativity: u8,
}

/// 进度：按块报，开始时 `0/n`。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileProgress {
    pub done: u32,
    pub total: u32,
}

/// 后端要实现的一块：输入是 bicubic 之后的 `TILE × TILE × 3`（NHWC 交错、0..1），返回同形的输出（0..1）。一块慢的后端
/// （candle 在 CPU 上）在块内也查 `cancel`，为真时返回 [`Cancelled`]。
pub trait TileModel {
    fn infer(&mut self, tile: &[f32], timestep_index: usize, t: f32, cancel: &dyn Fn() -> bool) -> Result<Vec<f32>>;
}

/// 请求合不合规矩：倍数、档位、尺寸。不碰设备。消息是给日志与错误响应的英文。
pub fn check_request(config: &DitConfig, request: &UpscaleRequest) -> std::result::Result<(usize, f32), String> {
    let t = timestep(request.factor, request.creativity)
        .ok_or_else(|| format!("unsupported factor {} or creativity {}", request.factor, request.creativity))?;
    let index = config
        .timestep_index(t)
        .ok_or_else(|| format!("timestep {t} is not baked into this model"))?;
    let (w, h) = (request.image.width as usize, request.image.height as usize);
    if w == 0 || h == 0 {
        return Err("empty image".into());
    }
    if w.max(h) * request.factor as usize > MAX_OUTPUT_EDGE {
        return Err(format!("output edge exceeds {MAX_OUTPUT_EDGE}"));
    }
    Ok((index, t))
}

/// 跑一次放大：切块、逐块推理、拼回。`cancel` 在块间查看，为真时返回 [`Cancelled`]。
pub fn upscale(
    model: &mut dyn TileModel,
    config: &DitConfig,
    request: &UpscaleRequest,
    progress: &mut dyn FnMut(TileProgress),
    cancel: &dyn Fn() -> bool,
) -> Result<RawImage> {
    let (index, t) = check_request(config, request).map_err(anyhow::Error::msg)?;
    let image = &request.image;
    let (width, height) = (image.width as usize, image.height as usize);
    let factor = request.factor as usize;
    let plan = tiling::Plan::new(width, height, factor, TILE, OVERLAP);
    let planes = tiling::Planes::from_rgba(width, height, &image.pixels).pad_replicate(plan.lq_tile);
    let total = plan.tile_count() as u32;
    progress(TileProgress { done: 0, total });
    let mut blender = tiling::Blender::new(plan.clone());
    for i in 0..plan.tile_count() {
        if cancel() {
            return Err(Cancelled.into());
        }
        let (row, col) = plan.cell(i);
        let lq = planes.crop_hwc(plan.tops[row], plan.lefts[col], plan.lq_tile);
        let input = tiling::bicubic(&lq, plan.lq_tile, TILE);
        let output = model.infer(&input, index, t, cancel)?;
        if output.len() != TILE * TILE * 3 {
            bail!("tile model returned {} values", output.len());
        }
        blender.add(row, col, &output);
        progress(TileProgress { done: i as u32 + 1, total });
    }
    let (w, h, pixels) = blender.finish();
    Ok(RawImage {
        width: w as u32,
        height: h as u32,
        pixels,
    })
}

/// 真权重对拍测试共用的：把一个快照目录（`transformer/`、`vae/`）当成模型包，与图片 PSNR。
#[cfg(test)]
pub(crate) mod test_support {
    use crate::bundle::{FAMILY_KANDINSKY_IMAGE_SR, FileEntry, ModelFiles, VerifiedFiles};
    use crate::image::RawImage;
    use std::path::Path;

    pub fn directory(dir: &Path) -> VerifiedFiles {
        let mut files = Vec::new();
        for sub in ["transformer", "vae"] {
            for entry in std::fs::read_dir(dir.join(sub)).unwrap() {
                let path = entry.unwrap().path();
                files.push(FileEntry {
                    path: path.strip_prefix(dir).unwrap().to_string_lossy().into_owned(),
                    sha256: String::new(),
                    byte_length: std::fs::metadata(&path).unwrap().len(),
                });
            }
        }
        ModelFiles {
            family: FAMILY_KANDINSKY_IMAGE_SR.into(),
            revision: "local".into(),
            dir: dir.to_string_lossy().into_owned(),
            files,
        }
        .verify("upscale")
        .unwrap()
    }

    /// RGB 三通道的 PSNR（dB）。
    pub fn psnr(a: &RawImage, b: &RawImage) -> f64 {
        assert_eq!((a.width, a.height), (b.width, b.height));
        let mut se = 0.0f64;
        let mut n = 0usize;
        for (p, q) in a.pixels.as_chunks::<4>().0.iter().zip(b.pixels.as_chunks::<4>().0) {
            for c in 0..3 {
                let d = p[c] as f64 - q[c] as f64;
                se += d * d;
                n += 1;
            }
        }
        10.0 * (255.0f64 * 255.0 / (se / n as f64)).log10()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> DitConfig {
        serde_json::from_value(serde_json::json!({
            "in_visual_dim": 16, "out_visual_dim": 16, "time_dim": 512, "patch_size": [1, 2, 2], "model_dim": 2560,
            "ff_dim": 10240, "num_visual_blocks": 50, "axes_dims": [32, 48, 48],
            "baked_timesteps": [0.005, 0.01, 0.015, 0.02, 0.025, 0.035, 0.05, 0.07, 0.086, 0.1, 0.118, 0.134, 0.15, 0.17,
                0.18, 0.1885, 0.207, 0.21, 0.2255, 0.244, 0.27, 0.278, 0.3, 0.312, 0.346, 0.38],
            "baked_latent_size": 128, "baked_visual_modulation": true, "visual_cond": false
        }))
        .unwrap()
    }

    #[test]
    fn every_creativity_level_is_baked() {
        let config = config();
        assert_eq!((config.head_dim(), config.heads()), (128, 20));
        for factor in FACTORS {
            for level in 0..=MAX_CREATIVITY {
                let t = timestep(factor, level).unwrap();
                assert!(config.timestep_index(t).is_some(), "x{factor} level {level}");
            }
        }
        assert_eq!(timestep(4, DEFAULT_CREATIVITY), Some(0.244));
        assert_eq!(timestep(3, 0), None);
        assert_eq!(timestep(2, 9), None);
    }

    struct Identity;

    impl TileModel for Identity {
        fn infer(&mut self, tile: &[f32], _: usize, _: f32, _: &dyn Fn() -> bool) -> Result<Vec<f32>> {
            Ok(tile.to_vec())
        }
    }

    #[test]
    fn identity_model_reproduces_a_flat_image_at_twice_the_size() {
        let image = RawImage {
            width: 600,
            height: 300,
            pixels: [200u8, 100, 50, 255].repeat(600 * 300),
        };
        let request = UpscaleRequest {
            image,
            factor: 2,
            creativity: DEFAULT_CREATIVITY,
        };
        let mut seen = Vec::new();
        let out = upscale(&mut Identity, &config(), &request, &mut |p| seen.push(p.done), &|| false).unwrap();
        assert_eq!((out.width, out.height), (1200, 600));
        assert_eq!(seen, [0, 1, 2]);
        // 200/255 → ×255 截断可能少 1。
        assert!(
            out.pixels
                .as_chunks::<4>()
                .0
                .iter()
                .all(|p| p[0] >= 199 && p[1] >= 99 && p[2] >= 49 && p[3] == 255)
        );
    }

    #[test]
    fn rejects_oversized_output_and_unknown_levels() {
        let config = config();
        let image = RawImage {
            width: 3000,
            height: 10,
            pixels: vec![0; 3000 * 10 * 4],
        };
        let mut request = UpscaleRequest {
            image,
            factor: 4,
            creativity: 0,
        };
        assert!(check_request(&config, &request).unwrap_err().contains("8192"));
        request.factor = 2;
        assert!(check_request(&config, &request).is_ok());
        request.creativity = 9;
        assert!(check_request(&config, &request).is_err());
    }

    #[test]
    fn cancel_stops_between_tiles() {
        let request = UpscaleRequest {
            image: RawImage {
                width: 8,
                height: 8,
                pixels: vec![0; 8 * 8 * 4],
            },
            factor: 4,
            creativity: 0,
        };
        let error = upscale(&mut Identity, &config(), &request, &mut |_| {}, &|| true).unwrap_err();
        assert!(error.is::<Cancelled>());
    }
}
