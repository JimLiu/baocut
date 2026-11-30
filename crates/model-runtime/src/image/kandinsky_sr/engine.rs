//! MLX 引擎：常驻 DiT 与 VAE，一块一块跑「编码 → 预测速度 → `z − t·v` → 解码」。
//!
//! 每块按阶段限 MLX 的空闲缓冲（[`CacheLimit`]），块结束还原上限并清空：运行时缺省的缓存会留住整块的临时缓冲。
//! 实测（M5 Max，1200×630 ×2，6 块）：VAE 分条加阶段缓存上限之前活跃峰值 15.2 GiB、进程 footprint 峰值 24.0 GiB、29.1 s；
//! 之后 8.9 GiB、10.0 GiB、30.0 s；DiT 再量化成 8 bit（见 [`super::dit`]）后 5.5 GiB、6.6 GiB、31.4 s。

use anyhow::Result;
use mlx_rs::{Array, Dtype, ops};

use super::dit::Dit;
use super::vae::Vae;
use super::{DitConfig, TILE, TileModel, VAE_SCALING};
use crate::backend::mlx::runtime::{CacheLimit, ensure_metal_device};
use crate::bundle::VerifiedFiles;

/// DiT 阶段的空闲缓冲上限：50 层的权重与激活尺寸逐层重复，256 MB 够分配器复用。
const DIT_CACHE_LIMIT: usize = 256 << 20;

/// VAE 阶段的空闲缓冲上限。VAE 按行分条后各条尺寸重复，缓存复用得上：上限 0 时慢约 40%（6 块 30.0 → 42.0 s），
/// 512 MB 慢约 20%；1 GiB 与不限只差 3%，footprint 少 1.7 GiB。
const VAE_CACHE_LIMIT: usize = 1 << 30;

pub struct KandinskySr {
    config: DitConfig,
    dit: Dit,
    vae: Vae,
}

impl KandinskySr {
    /// 模型包里要有 `transformer/config.json`、`transformer/*.safetensors` 与 `vae/*.safetensors`。
    pub fn load(files: &VerifiedFiles) -> Result<Self> {
        ensure_metal_device()?;
        let config = DitConfig::read(files.require("transformer/config.json")?)?;
        let vae = Vae::load(&files.require_extension_in("vae", "safetensors")?)?;
        let dit = Dit::load(&files.require_extension_in("transformer", "safetensors")?, config.clone())?;
        Ok(Self { config, dit, vae })
    }

    pub fn config(&self) -> &DitConfig {
        &self.config
    }
}

impl TileModel for KandinskySr {
    fn infer(&mut self, tile: &[f32], timestep_index: usize, t: f32, _cancel: &dyn Fn() -> bool) -> Result<Vec<f32>> {
        let side = TILE as i32;
        let pixels = Array::from_slice(tile, &[1, side, side, 3]);
        let input = pixels.multiply(Array::from_f32(2.0))?.subtract(Array::from_f32(1.0))?;
        let cache = CacheLimit::enter(VAE_CACHE_LIMIT);
        let lq = self.vae.encode(&input)?.multiply(Array::from_f32(VAE_SCALING))?;
        cache.phase(DIT_CACHE_LIMIT)?;
        let v = self.dit.forward(&lq, timestep_index)?;
        let corrected = lq.subtract(&v.multiply(Array::from_f32(t))?)?;
        corrected.eval()?;
        cache.phase(VAE_CACHE_LIMIT)?;
        let decoded = self.vae.decode(&corrected.divide(Array::from_f32(VAE_SCALING))?)?;
        let out = ops::clip(&decoded, (-1.0f32, 1.0f32))?
            .add(Array::from_f32(1.0))?
            .multiply(Array::from_f32(0.5))?
            .as_dtype(Dtype::Float32)?;
        out.eval()?;
        Ok(out.as_slice::<f32>().to_vec())
    }
}

#[cfg(test)]
mod tests {
    //! 真权重对拍：上游 Python（主分支烘表版，MPS bf16）导出的第 0 块中间量与整图输出。
    //!
    //! ```sh
    //! BAOCUT_KANDINSKY_SR_DIR=/path/to/snapshot BAOCUT_KANDINSKY_SR_GOLDEN=/path/to/golden \
    //!   cargo test -p model-runtime --lib kandinsky_sr::engine -- --ignored --test-threads=1 --nocapture
    //! ```
    //!
    //! 金样目录里每个用例有 `<name>-in.png`、`<name>.png`（上游输出）与 `<name>-tile0.safetensors`（`pixels` / `lq` / `v`
    //! / `decoded`，NCHW f32）与 `<name>-lq32.safetensors`（f32 VAE 的编码）。输出写到 `BAOCUT_KANDINSKY_SR_OUT`（缺省系统临时目录）。

    use super::*;
    use crate::image::job::decode_image;
    use crate::image::kandinsky_sr::test_support::{directory, psnr};
    use crate::image::kandinsky_sr::{DEFAULT_CREATIVITY, UpscaleRequest, timestep, upscale};
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    /// NCHW → NHWC。
    fn nhwc(a: &Array) -> Array {
        a.transpose_axes(&[0, 2, 3, 1]).unwrap()
    }

    fn report(name: &str, ours: &Array, theirs: &Array) -> f32 {
        let diff = ours.subtract(theirs).unwrap().abs().unwrap();
        let max = diff.max(None).unwrap().item::<f32>();
        let mean = diff.mean(None).unwrap().item::<f32>();
        let scale = theirs.abs().unwrap().mean(None).unwrap().item::<f32>();
        println!("{name}: max |Δ| {max:.4}, mean |Δ| {mean:.5}, mean |ref| {scale:.4}");
        mean / scale
    }

    #[test]
    #[ignore = "needs BAOCUT_KANDINSKY_SR_DIR and BAOCUT_KANDINSKY_SR_GOLDEN"]
    fn matches_the_python_reference() {
        let (Some(dir), Some(golden)) = (
            std::env::var_os("BAOCUT_KANDINSKY_SR_DIR"),
            std::env::var_os("BAOCUT_KANDINSKY_SR_GOLDEN"),
        ) else {
            println!("skipped: BAOCUT_KANDINSKY_SR_DIR / BAOCUT_KANDINSKY_SR_GOLDEN not set");
            return;
        };
        let golden = PathBuf::from(golden);
        let out_dir = std::env::var_os("BAOCUT_KANDINSKY_SR_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let started = Instant::now();
        let mut model = KandinskySr::load(&directory(Path::new(&dir))).unwrap();
        println!("load {:.1}s", started.elapsed().as_secs_f64());

        for (name, factor) in [("demo160-x4-c4", 4u32), ("scene-crop-x2-c4", 2)] {
            let tensors = Array::load_safetensors(golden.join(format!("{name}-tile0.safetensors"))).unwrap();
            let t = timestep(factor, DEFAULT_CREATIVITY).unwrap();
            let index = model.config().timestep_index(t).unwrap();

            let pixels = nhwc(&tensors["pixels"]);
            let lq = model
                .vae
                .encode(
                    &pixels
                        .multiply(Array::from_f32(2.0))
                        .unwrap()
                        .subtract(Array::from_f32(1.0))
                        .unwrap(),
                )
                .unwrap()
                .multiply(Array::from_f32(VAE_SCALING))
                .unwrap();
            // bf16 编码离 f32 本来就有 2–4%（上游自己的 bf16 也是），所以编码拿 f32 参考（`<name>-lq32`）量，误差不超过上游 bf16 的 1.5 倍。
            report(&format!("{name} encode vs python bf16"), &lq, &nhwc(&tensors["lq"]));
            let lq32 = Array::load_safetensors(golden.join(format!("{name}-lq32.safetensors"))).unwrap();
            let ours = report(&format!("{name} encode vs f32"), &lq, &nhwc(&lq32["lq32"]));
            let theirs = report(&format!("{name} python bf16 vs f32"), &nhwc(&tensors["lq"]), &nhwc(&lq32["lq32"]));
            assert!(ours < theirs * 1.5, "{name}: encode error {ours:.4} vs python bf16 {theirs:.4}");

            let v = model.dit.forward(&nhwc(&tensors["lq"]), index).unwrap();
            let v_ref = tensors["v"].reshape(&[1, 128, 128, 16]).unwrap();
            assert!(report(&format!("{name} dit"), &v, &v_ref) < 0.05);

            let planar = tensors["pixels"].as_slice::<f32>();
            let plane = 1024 * 1024;
            let tile: Vec<f32> = (0..plane * 3).map(|i| planar[(i % 3) * plane + i / 3]).collect();
            let decoded = Array::from_slice(&model.infer(&tile, index, t, &|| false).unwrap(), &[1, 1024, 1024, 3]);
            let reference = nhwc(&tensors["decoded"]);
            report(&format!("{name} tile"), &decoded, &reference);
            let mse = decoded
                .subtract(&reference)
                .unwrap()
                .square()
                .unwrap()
                .mean(None)
                .unwrap()
                .item::<f32>();
            let tile_db = -10.0 * mse.log10();
            println!("{name} tile: PSNR {tile_db:.2} dB");
            assert!(tile_db > 30.0, "{name}: tile PSNR {tile_db:.2} dB");

            let request = UpscaleRequest {
                image: decode_image(&golden.join(format!("{name}-in.png"))).unwrap(),
                factor,
                creativity: DEFAULT_CREATIVITY,
            };
            let config = model.config().clone();
            let started = Instant::now();
            let image = upscale(&mut model, &config, &request, &mut |_| {}, &|| false).unwrap();
            let seconds = started.elapsed().as_secs_f64();
            let reference = decode_image(&golden.join(format!("{name}.png"))).unwrap();
            let db = psnr(&image, &reference);
            let gib = |b: usize| b as f64 / (1u64 << 30) as f64;
            println!(
                "{name}: {}x{} in {seconds:.1}s, PSNR {db:.2} dB vs Python; MLX active {:.2} GiB, peak {:.2} GiB",
                image.width,
                image.height,
                gib(mlx_rs::memory::get_active_memory()),
                gib(mlx_rs::memory::get_peak_memory())
            );
            std::fs::write(
                out_dir.join(format!("{name}-rust.png")),
                crate::image::png::encode_rgba(&image).unwrap(),
            )
            .unwrap();
            assert!(db > 30.0, "{name}: PSNR {db:.2} dB");
        }
    }
}
