//! Kandinsky ImageSR 2.0 的 candle 引擎（CPU；`cuda` feature 时 NVIDIA CUDA），与 MLX 路径读同一个模型包。
//!
//! 计算精度按设备：CPU 上 f32，CUDA 上 bf16（与 Qwen-Image 的 candle 路径同）。CPU 上一块 1024² 要几分钟，只当没有
//! GPU 时的兜底；DiT 在层间、VAE 解码在级间查取消。

mod dit;
mod vae;

use anyhow::Result;
use candle_core::{DType, Device, Tensor};

use super::{DitConfig, TILE, TileModel, VAE_SCALING};
use crate::backend::candle::annotate_out_of_memory;
use crate::bundle::VerifiedFiles;
use crate::image::Cancelled;

pub struct KandinskySr {
    config: DitConfig,
    device: Device,
    dit: dit::Dit,
    vae: vae::Vae,
}

impl KandinskySr {
    /// 模型包里要有 `transformer/config.json`、`transformer/*.safetensors` 与 `vae/*.safetensors`。
    pub fn load(files: &VerifiedFiles, device: Device) -> Result<Self> {
        let dtype = if device.is_cuda() { DType::BF16 } else { DType::F32 };
        let config = DitConfig::read(files.require("transformer/config.json")?)?;
        let vae = vae::Vae::load(&files.require_extension_in("vae", "safetensors")?, &device, dtype)?;
        let dit = dit::Dit::load(
            &files.require_extension_in("transformer", "safetensors")?,
            config.clone(),
            &device,
            dtype,
        )?;
        Ok(Self { config, device, dit, vae })
    }

    pub fn config(&self) -> &DitConfig {
        &self.config
    }

    fn run(&mut self, tile: &[f32], index: usize, t: f32, cancel: &dyn Fn() -> bool) -> Result<Vec<f32>> {
        let pixels = Tensor::from_slice(tile, (1, TILE, TILE, 3), &self.device)?;
        let lq = (self.vae.encode(&((pixels * 2.0)? - 1.0)?)? * VAE_SCALING as f64)?;
        if cancel() {
            return Err(Cancelled.into());
        }
        let v = self.dit.forward(&lq, index, cancel)?;
        let corrected = (lq - (v * t as f64)?)?;
        let decoded = self.vae.decode(&(corrected / VAE_SCALING as f64)?, cancel)?;
        let out = ((decoded.clamp(-1.0f32, 1.0f32)? + 1.0)? * 0.5)?;
        Ok(out.flatten_all()?.to_vec1::<f32>()?)
    }
}

impl TileModel for KandinskySr {
    fn infer(&mut self, tile: &[f32], timestep_index: usize, t: f32, cancel: &dyn Fn() -> bool) -> Result<Vec<f32>> {
        self.run(tile, timestep_index, t, cancel).map_err(annotate_out_of_memory)
    }
}

#[cfg(test)]
mod tests {
    //! 真权重对拍（与 MLX 路径同一份金样，见 `engine.rs` 的测试说明）。CPU 上是 f32，一块要几分钟，用 release 跑：
    //!
    //! ```sh
    //! BAOCUT_KANDINSKY_SR_DIR=/path/to/snapshot BAOCUT_KANDINSKY_SR_GOLDEN=/path/to/golden \
    //!   cargo test --release -p model-runtime --features backend-candle --lib kandinsky_sr::candle -- --ignored --nocapture
    //! ```

    use super::*;
    use crate::image::job::decode_image;
    use crate::image::kandinsky_sr::test_support::{directory, psnr};
    use crate::image::kandinsky_sr::{DEFAULT_CREATIVITY, UpscaleRequest, timestep, upscale};
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    /// NCHW → NHWC。
    fn nhwc(t: &Tensor) -> Tensor {
        t.permute((0, 2, 3, 1)).unwrap().contiguous().unwrap()
    }

    /// 平均绝对误差除以参考的平均绝对值。
    fn relative(name: &str, ours: &Tensor, theirs: &Tensor) -> f32 {
        let mean = (ours - theirs)
            .unwrap()
            .abs()
            .unwrap()
            .mean_all()
            .unwrap()
            .to_scalar::<f32>()
            .unwrap();
        let scale = theirs.abs().unwrap().mean_all().unwrap().to_scalar::<f32>().unwrap();
        println!("{name}: mean |Δ| {mean:.5}, mean |ref| {scale:.4}");
        mean / scale
    }

    #[test]
    #[ignore = "needs BAOCUT_KANDINSKY_SR_DIR and BAOCUT_KANDINSKY_SR_GOLDEN; minutes on the CPU"]
    fn matches_the_python_reference_on_the_cpu() {
        let (Some(dir), Some(golden)) = (
            std::env::var_os("BAOCUT_KANDINSKY_SR_DIR"),
            std::env::var_os("BAOCUT_KANDINSKY_SR_GOLDEN"),
        ) else {
            println!("skipped: BAOCUT_KANDINSKY_SR_DIR / BAOCUT_KANDINSKY_SR_GOLDEN not set");
            return;
        };
        let golden = PathBuf::from(golden);
        let device = Device::Cpu;
        let mut model = KandinskySr::load(&directory(Path::new(&dir)), device.clone()).unwrap();
        let name = "demo160-x4-c4";
        let tensors = candle_core::safetensors::load(golden.join(format!("{name}-tile0.safetensors")), &device).unwrap();
        let lq32 = candle_core::safetensors::load(golden.join(format!("{name}-lq32.safetensors")), &device).unwrap();
        let index = model.config().timestep_index(timestep(4, DEFAULT_CREATIVITY).unwrap()).unwrap();

        // f32 的编码应当贴着 f32 参考。
        let started = Instant::now();
        let pixels = nhwc(&tensors["pixels"]);
        let lq = (model.vae.encode(&((&pixels * 2.0).unwrap() - 1.0).unwrap()).unwrap() * VAE_SCALING as f64).unwrap();
        println!("encode {:.1}s", started.elapsed().as_secs_f64());
        assert!(relative("encode vs f32", &lq, &nhwc(&lq32["lq32"])) < 0.005);

        // 参考的速度是 bf16 算的，f32 与它差在 bf16 的量级。
        let started = Instant::now();
        let v = model.dit.forward(&nhwc(&tensors["lq"]), index, &|| false).unwrap();
        println!("dit {:.1}s", started.elapsed().as_secs_f64());
        assert!(relative("dit vs python bf16", &v, &tensors["v"].reshape((1, 128, 128, 16)).unwrap()) < 0.05);

        let request = UpscaleRequest {
            image: decode_image(&golden.join(format!("{name}-in.png"))).unwrap(),
            factor: 4,
            creativity: DEFAULT_CREATIVITY,
        };
        let config = model.config().clone();
        let started = Instant::now();
        let image = upscale(&mut model, &config, &request, &mut |_| {}, &|| false).unwrap();
        let db = psnr(&image, &decode_image(&golden.join(format!("{name}.png"))).unwrap());
        println!("{name}: {:.1}s, PSNR {db:.2} dB vs Python", started.elapsed().as_secs_f64());
        if let Some(out) = std::env::var_os("BAOCUT_KANDINSKY_SR_OUT") {
            let png = crate::image::png::encode_rgba(&image).unwrap();
            std::fs::write(PathBuf::from(out).join(format!("{name}-candle.png")), png).unwrap();
        }
        assert!(db > 30.0, "PSNR {db:.2} dB");
    }
}
