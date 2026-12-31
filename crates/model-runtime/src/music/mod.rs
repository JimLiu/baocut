//! 本地音乐生成（capability `music`，Model Worker 协议规范 §2.5.9）：引擎 trait、本构建认识的 family 与 `job.run` 的编排。
//!
//! 只有由 Model Worker 执行的音乐模型在这里；YuE2、ACE Music 等 GGUF 由 audio.cpp 引擎执行，不经过 Worker（§4.4）。
//!
//! - [`groova`]：GroovaMusic（风格描述 + 歌词 → 48 kHz 立体声），MLX，只在 `backend-mlx` + macOS Apple Silicon 上编译模型图。
//! - [`job`]：一次生成任务的编排。
//!
//! 引擎实例持有设备句柄，不是 `Send`：在哪个线程加载就在哪个线程生成。

pub mod groova;
pub mod job;

use anyhow::Result;

use crate::bundle::{FAMILY_GROOVA_MUSIC, VerifiedFiles};
use crate::protocol::{ErrorBody, MusicOptions, music_not_wired};

/// 生成的进度。
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MusicProgress {
    /// 写乐谱：已有多少个 token。
    Planning { tokens: usize },
    /// 出音频：已有多少秒。最后多长由模型决定，没有总数。
    Generating { seconds: f64 },
    /// 解码成波形。
    Decoding,
}

/// 生成的音乐，立体声，样本在 `[-1, 1]`。
pub struct Music {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub sample_rate: u32,
    pub score_tokens: usize,
    /// 到了时长上限还没写完。
    pub truncated: bool,
}

/// 一个已加载的本地音乐模型。持有设备句柄，不是 `Send`。
pub trait MusicEngine {
    /// 模型族（`components.music.family`）。
    fn family(&self) -> &'static str;

    /// 这只模型做不做得到这个请求；文本放不下是 `INPUT_TOO_LONG`。不碰设备。
    fn check(&self, options: &MusicOptions) -> Result<(), ErrorBody>;

    /// 生成一首。`progress` 回 `false` 就停下并返回 `None`。
    fn generate(&mut self, options: &MusicOptions, progress: &mut dyn FnMut(MusicProgress) -> bool) -> Result<Option<Music>>;
}

/// 本构建认识的音乐 family（`components.music.family`）。
pub const MUSIC_FAMILIES: [&str; 1] = [FAMILY_GROOVA_MUSIC];

/// 这个 family 在这个构建里能不能加载：GroovaMusic 只有 MLX（Apple Silicon）。
pub fn family_available(family: &str) -> bool {
    family == FAMILY_GROOVA_MUSIC && cfg!(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))
}

/// 这个构建能加载的音乐 family。`worker.hello` 的 `musicFamilies` 就是它；非空时才声明 `music` 能力（协议规范 §2.1）。
pub fn available_families() -> Vec<&'static str> {
    MUSIC_FAMILIES.into_iter().filter(|family| family_available(family)).collect()
}

/// 加载一只引擎，权重常驻到卸载。
pub fn load(files: &VerifiedFiles) -> Result<Box<dyn MusicEngine>> {
    if !family_available(&files.family) {
        return Err(music_not_wired(Some(&files.family)).into());
    }
    load_available(files)
}

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
fn load_available(files: &VerifiedFiles) -> Result<Box<dyn MusicEngine>> {
    Ok(Box::new(groova::Groova::load(&groova::GroovaFiles {
        config: files.require("groova/config.json")?,
        weights: files.require("groova/model.safetensors")?,
        tokenizer: files.require("groova/tokenizer.json")?,
        tokenizer_config: files.require("groova/tokenizer_config.json")?,
        decoder: files.require("msvae/model.safetensors")?,
    })?))
}

#[cfg(not(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64")))]
fn load_available(files: &VerifiedFiles) -> Result<Box<dyn MusicEngine>> {
    Err(music_not_wired(Some(&files.family)).into())
}
