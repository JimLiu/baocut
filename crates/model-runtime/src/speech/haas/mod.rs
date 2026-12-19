//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/model.cpp / ondevice/gguf/src/encoder.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas-ja（third-intelligence 的日语 ASR，Apache-2.0）：NeMo FastConformer 编码器 + TDT 解码器，预测网络是 Kimi Delta
//! Attention。模型文件是官方的单个 GGUF（`third-intelligence/Haas-ja-v1.5-GGUF`），按上游 `haas-gguf`（
//! `third-intelligence/Haas-ASR` 的 `ondevice/gguf`）的算法移植成 Rust。
//!
//! 后端无关的部分放这里：GGUF 读取、超参数、log-mel 前端、预测网络与贪心 TDT 解码、反分词，都在主机上用 f32 算。
//! 编码器（下采样卷积 + 24 层 Conformer + `joint.enc` 投影）是后端各自的实现（MLX、candle），经 [`HaasEncoder`] 接进来。
//!
//! 只做离线识别：输出风格固定用模型默认的 `verbatim`；流式（`haas.unified.*`）、说话人调制（FiLM）与自定义词表加权都不用。

pub mod config;
pub mod decoder;
pub mod frontend;
pub mod gguf;
pub mod text;

use anyhow::{Result, ensure};

pub use config::HaasConfig;
use decoder::{DecodedToken, Decoder};
use frontend::Frontend;
pub use gguf::GgufFile;
use text::Detokenizer;

use super::{Recognition, RecognitionRequest, SpeechRecognizer, TranscriptStyle};

/// 模型只认日语：识别出字时报这个语言名（[`super::autolang::code_from_name`] 认得它）。
const LANGUAGE_NAME: &str = "Japanese";

/// 编码器的后端实现。
pub trait HaasEncoder {
    /// 归一化后的 log-mel `[frames][n_mels]` → 过了 `joint.enc` 投影的编码器输出 `[T][joint_hidden]`，
    /// `T = config.encoder_frames(frames)`。
    fn encode(&mut self, mel: &[f32], frames: usize) -> Result<Vec<f32>>;
}

/// 相对位置编码（NeMo 的 `RelPositionalEncoding`）：位置从 `T - 1` 递减到 `-(T - 1)` 共 `2T - 1` 行，每行
/// `[sin, cos]` 交错。频率按单精度算，与上游一致。
pub fn relative_positions(d_model: usize, base: f32, frames: usize) -> Vec<f32> {
    let neg_log_base = (-f64::from(base).ln() / d_model as f64) as f32;
    let inv_freq: Vec<f32> = (0..d_model / 2).map(|i| ((2 * i) as f32 * neg_log_base).exp()).collect();
    let rows = 2 * frames - 1;
    let mut table = vec![0f32; rows * d_model];
    for (r, row) in table.chunks_exact_mut(d_model).enumerate() {
        let position = (frames as f32 - 1.0) - r as f32;
        for (i, &freq) in inv_freq.iter().enumerate() {
            let angle = position * freq;
            row[2 * i] = angle.sin();
            row[2 * i + 1] = angle.cos();
        }
    }
    table
}

/// 在主机上算的部分，两个后端共用。
pub struct HaasHost {
    config: HaasConfig,
    frontend: Frontend,
    decoder: Decoder,
    detokenizer: Detokenizer,
}

impl HaasHost {
    pub fn load(file: &GgufFile, config: &HaasConfig) -> Result<Self> {
        ensure!(
            config.sample_rate == 16_000,
            "Haas models are expected at 16 kHz, got {} Hz",
            config.sample_rate
        );
        Ok(Self {
            config: config.clone(),
            frontend: Frontend::load(file, config)?,
            decoder: Decoder::load(file, config)?,
            detokenizer: Detokenizer::load(file, config.vocab_size)?,
        })
    }

    pub fn config(&self) -> &HaasConfig {
        &self.config
    }
}

/// 一段音频的识别结果：文本与逐个标签（带编码器帧）。
pub struct HaasTranscript {
    pub text: String,
    pub tokens: Vec<DecodedToken>,
}

pub struct HaasRecognizer<E> {
    host: HaasHost,
    encoder: E,
}

impl<E: HaasEncoder> HaasRecognizer<E> {
    /// 从打开的模型文件读权重：主机上的部分在这里读，编码器交给 `load_encoder`（后端在里面把权重搬上设备）。之后
    /// 调用方可以放掉文件映射。
    pub fn load(file: &GgufFile, config: &HaasConfig, load_encoder: impl FnOnce(&GgufFile, &HaasConfig) -> Result<E>) -> Result<Self> {
        let host = HaasHost::load(file, config)?;
        let encoder = load_encoder(file, config)?;
        Ok(Self { host, encoder })
    }

    pub fn config(&self) -> &HaasConfig {
        self.host.config()
    }

    /// 16 kHz 单声道音频 → 文本，按 `style` 的写法。不足两个 mel 帧（20 ms）的音频没有可识别的内容，返回空文本。
    pub fn transcribe(&mut self, audio: &[f32], style: TranscriptStyle) -> Result<HaasTranscript> {
        let Some(mel) = self.host.frontend.log_mel(audio) else {
            return Ok(HaasTranscript {
                text: String::new(),
                tokens: Vec::new(),
            });
        };
        let frames = self.host.config.encoder_frames(mel.frames);
        let projected = self.encoder.encode(&mel.values, mel.frames)?;
        ensure!(
            projected.len() == frames * self.host.config.joint_hidden,
            "the encoder returned {} values for {frames} frames",
            projected.len()
        );
        let tokens = self.host.decoder.greedy(&projected, frames, style == TranscriptStyle::Clean)?;
        let text = self.host.detokenizer.decode(tokens.iter().map(|token| token.id));
        Ok(HaasTranscript { text, tokens })
    }

    /// 预热：跑一遍一秒的静音，让后端编译好内核、分配好缓冲区。
    pub fn warmup(&mut self) -> Result<()> {
        self.transcribe(&vec![0.0; 16_000], TranscriptStyle::Verbatim).map(|_| ())
    }
}

impl<E: HaasEncoder> SpeechRecognizer for HaasRecognizer<E> {
    /// 语言与提示都不进模型：只认日语（加载前 [`super::language::supports`] 已挡掉别的语言），提示由流水线记成
    /// `hint-ignored`。写法进预测网络。
    fn recognize(&mut self, audio: &[f32], request: &RecognitionRequest<'_>) -> Result<Recognition> {
        let transcript = self.transcribe(audio, request.style)?;
        let language_name = (!transcript.text.is_empty()).then(|| LANGUAGE_NAME.to_owned());
        Ok(Recognition {
            text: transcript.text,
            language_name,
            degenerate: false,
        })
    }

    /// `verbatim` 总能；`clean` 要模型学过 `intended` 写法（Haas-ja v1.5 学过）。
    fn supports_style(&self, style: TranscriptStyle) -> bool {
        style == TranscriptStyle::Verbatim || self.host.decoder.has_clean_mode()
    }
}
