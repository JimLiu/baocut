//! 导出输入（Runtime 写的 JSON 文件）：冻结的序列与素材、文档正文、素材的位置、输出设置与工具位置。

use std::path::{Path, PathBuf};

use editor_semantics::{MediaTime, Rate, Ratio, frame_time, frames_at};
use frame_render::{FrozenDocument, SpeakerActivity};
use media_core::Tools;
use media_core::encode::{AudioTrack, Container, EncodeSettings, Quality, VideoCodec};
use render_graph::PlanDocument;
use render_graph::video_plan::PictureRect;
use serde::Deserialize;
use video_model::FrameRateInfo;

use crate::Failure;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    /// 逐帧求计划用的视频（引擎 `exports.plan` 的 `document`）。
    pub document: PlanDocument,
    pub sequence_id: String,
    /// 序列时间的精确范围 `[start, end)`。
    pub range: InputRange,
    #[serde(default)]
    pub documents: Vec<FrozenDocument>,
    /// 各说话人在序列上说话的区间（引擎 `exports.plan` 的 `speakers`，写了 `speaker` 的声波用）；没有时按视频里没有转写画。
    #[serde(default)]
    pub speakers: Option<SpeakerActivity>,
    pub assets: Vec<InputAsset>,
    /// 冻结的本机字体 face（架构设计 §9.11 的「字体」）：画第一帧之前按摘要核对、抽出来装进渲染器。
    #[serde(default)]
    pub fonts: Vec<InputFont>,
    pub output: OutputSettings,
    #[serde(default = "yes")]
    pub burn_captions: bool,
    #[serde(default)]
    pub on_unsupported: OnUnsupported,
    pub tools: InputTools,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize)]
pub struct InputRange {
    pub start: MediaTime,
    pub end: MediaTime,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputAsset {
    pub asset_id: String,
    pub revision: String,
    /// 绝对路径。
    pub path: PathBuf,
    #[serde(default)]
    pub media_type: Option<String>,
}

/// 冻结时找到的一个本机字体 face：所在文件（绝对路径）、文件里第几个与整个文件的摘要和字节数。
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputFont {
    pub family: String,
    pub weight: u16,
    pub italic: bool,
    pub path: PathBuf,
    pub face_index: u32,
    /// `sha256:` 加十六进制。
    pub content_hash: String,
    pub byte_length: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OnUnsupported {
    #[default]
    Fail,
    Skip,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputSettings {
    pub path: PathBuf,
    pub format: String,
    #[serde(default)]
    pub codec: Option<String>,
    pub width: u32,
    pub height: u32,
    pub fps: Rate,
    #[serde(default)]
    pub crf: Option<u32>,
    #[serde(default)]
    pub bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub audio: Option<OutputAudio>,
    /// 画面在输出里的位置（引擎 `exports.plan` 的 `output.picture`）：没有时铺满输出；比输出小时画在这一块里，其余是黑边。
    #[serde(default)]
    pub picture: Option<PictureRect>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputAudio {
    pub path: PathBuf,
    pub bitrate_kbps: u32,
}

#[derive(Deserialize)]
pub struct InputTools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

impl OutputSettings {
    /// 画面在输出里的位置：没写时铺满输出。
    pub fn picture(&self) -> PictureRect {
        self.picture.unwrap_or(PictureRect {
            x: 0,
            y: 0,
            width: self.width,
            height: self.height,
        })
    }
}

fn invalid(message: impl Into<String>) -> Failure {
    Failure::new("INVALID_PARAMS", message)
}

impl Input {
    pub fn load(path: &Path) -> Result<Input, Failure> {
        let text = std::fs::read_to_string(path).map_err(|e| invalid(format!("failed to read the export input: {e}")))?;
        let input: Input = serde_json::from_str(&text).map_err(|e| invalid(format!("the export input is not valid: {e}")))?;
        input.output.fps.validate("output.fps").map_err(|e| invalid(format!("{e:?}")))?;
        let (w, h) = (input.output.width, input.output.height);
        if w == 0 || h == 0 || w % 2 == 1 || h % 2 == 1 || w > 8192 || h > 8192 {
            return Err(invalid(format!(
                "output size {w}×{h} is not usable: width and height must be even numbers between 2 and 8192"
            )));
        }
        let p = input.output.picture();
        let fits = p.x.checked_add(p.width).is_some_and(|r| r <= w) && p.y.checked_add(p.height).is_some_and(|b| b <= h);
        if p.width < 2 || p.height < 2 || p.width % 2 == 1 || p.height % 2 == 1 || !fits {
            return Err(invalid(format!(
                "picture {}×{} at ({}, {}) is not usable: width and height must be even numbers of at least 2, and the picture must fit inside the {w}×{h} output",
                p.width, p.height, p.x, p.y
            )));
        }
        Ok(input)
    }

    pub fn tools(&self) -> Tools {
        Tools {
            ffmpeg: self.tools.ffmpeg.clone(),
            ffprobe: self.tools.ffprobe.clone(),
        }
    }

    pub fn range(&self) -> Result<(Ratio, Ratio), Failure> {
        let start = self.range.start.to_ratio("range.start").map_err(|e| invalid(format!("{e:?}")))?;
        let end = self.range.end.to_ratio("range.end").map_err(|e| invalid(format!("{e:?}")))?;
        if start.is_negative() || end <= start {
            return Err(Failure::new("EXPORT_RANGE_EMPTY", "the export range is empty"));
        }
        Ok((start, end))
    }

    /// 输出的帧数：范围长度乘输出帧率，向上取整（最后一帧覆盖范围的尾巴）。
    pub fn frame_count(&self) -> Result<u64, Failure> {
        let (start, end) = self.range()?;
        let duration = end.checked_sub(start).ok_or_else(|| invalid("the range is out of bounds"))?;
        let frames = frames_at(duration, self.output.fps)
            .ok_or_else(|| invalid("the range is out of bounds"))?
            .ceil();
        u64::try_from(frames).map_err(|_| invalid("the frame count is out of bounds"))
    }

    /// 第 `k` 个输出帧的序列时刻：`start + k / fps`，精确值。
    pub fn frame_time(&self, k: u64) -> Result<Ratio, Failure> {
        let (start, _) = self.range()?;
        frame_time(k as i128, self.output.fps)
            .and_then(|t| start.checked_add(t))
            .ok_or_else(|| invalid("the frame time is out of bounds"))
    }

    pub fn container(&self) -> Result<Container, Failure> {
        Container::parse(&self.output.format).ok_or_else(|| invalid(format!("unknown output format {}", self.output.format)))
    }

    pub fn codec(&self) -> Result<VideoCodec, Failure> {
        let container = self.container()?;
        let codec = match &self.output.codec {
            Some(name) => VideoCodec::parse(name).ok_or_else(|| invalid(format!("unknown video codec {name}")))?,
            None => container.default_codec(),
        };
        if !container.accepts(codec) {
            return Err(invalid(format!("{} cannot be stored in {}", codec.name(), self.output.format)));
        }
        Ok(codec)
    }

    pub fn encode_settings(&self) -> Result<EncodeSettings, Failure> {
        let codec = self.codec()?;
        let quality = match (self.output.bitrate_kbps, self.output.crf) {
            (Some(kbps), _) => Quality::BitrateKbps(kbps),
            (None, Some(crf)) if crf <= codec.max_crf() => Quality::Crf(crf),
            (None, Some(crf)) => {
                return Err(invalid(format!(
                    "CRF for {} must be between 0 and {}, got {crf}",
                    codec.name(),
                    codec.max_crf()
                )));
            }
            (None, None) => Quality::Crf(codec.default_crf()),
        };
        let frames = self.frame_count()?;
        Ok(EncodeSettings {
            width: self.output.width,
            height: self.output.height,
            fps_num: self.output.fps.num,
            fps_den: self.output.fps.den,
            codec,
            container: self.container()?,
            quality,
            audio: self.output.audio.as_ref().map(|a| AudioTrack {
                path: a.path.clone(),
                bitrate_kbps: a.bitrate_kbps,
            }),
            duration_seconds: frames as f64 * self.output.fps.den as f64 / self.output.fps.num as f64,
        })
    }

    pub fn asset(&self, id: &str, revision: &str) -> Option<&InputAsset> {
        self.assets.iter().find(|a| a.asset_id == id && a.revision == revision)
    }

    /// 素材版本的 PTS 原点（秒）：源时刻 0 对应它。
    pub fn pts_origin(&self, id: &str, revision: &str) -> f64 {
        self.document
            .assets
            .get(id)
            .and_then(|asset| asset.revisions.get(revision))
            .and_then(|r| r.video.as_ref())
            .and_then(|v| v.pts_origin.to_ratio("ptsOrigin").ok())
            .map_or(0.0, Ratio::to_f64)
    }

    /// 素材版本是恒定帧率时的帧率（每秒帧数）：解码按它吸附到源帧网格（[`media_core::decode::VideoDecoder::with_frame_rate`]）。
    /// 可变帧率与没有画面信息的素材是 `None`，按时间戳取帧。
    pub fn constant_frame_rate(&self, id: &str, revision: &str) -> Option<f64> {
        let video = self.document.assets.get(id)?.revisions.get(revision)?.video.as_ref()?;
        match video.frame_rate {
            FrameRateInfo::Cfr { rate } => Some(rate.ratio().to_f64()),
            FrameRateInfo::Vfr { .. } => None,
        }
    }
}
