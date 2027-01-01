//! Stem Fission 的权重表与基础层。
//!
//! 移植自 stem-fission（MIT License，Copyright (c) Meta Platforms, Inc. and affiliates）的
//! `stem_fission/{encoder,separator}.py` 里共用的层。
//! 修改：以 Rust 与 MLX 重写，卷积核换成通道在后的布局。
//! 原始许可全文：`crates/model-runtime/licenses/stem-fission.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。

use anyhow::{Context, Result, bail};
use mlx_rs::{Array, Dtype, fast, ops};
use std::cell::RefCell;
use std::collections::BTreeSet;
use std::path::Path;

use crate::torch_checkpoint::TorchCheckpoint;

/// 一个检查点。张量逐个取走、转成 `dtype` 并立即求值，所以加载的峰值只多一个 f32 张量。
pub struct Weights {
    checkpoint: TorchCheckpoint,
    dtype: Dtype,
    unused: RefCell<BTreeSet<String>>,
}

impl Weights {
    pub fn open(path: &Path, dtype: Dtype) -> Result<Self> {
        let checkpoint = TorchCheckpoint::open(path)?;
        let unused = RefCell::new(checkpoint.names().map(str::to_owned).collect());
        Ok(Self { checkpoint, dtype, unused })
    }

    pub fn take(&self, name: &str, shape: &[i32]) -> Result<Array> {
        self.take_permuted(name, shape, &[])
    }

    /// 取走一个张量，核对形状（上游的布局），再按 `axes` 换轴。
    fn take_permuted(&self, name: &str, shape: &[i32], axes: &[i32]) -> Result<Array> {
        let (stored, bytes) = self.checkpoint.tensor(name).with_context(|| format!("missing weight {name}"))?;
        if !stored.iter().copied().eq(shape.iter().map(|&length| length as usize)) {
            bail!("weight {name} has shape {stored:?}, expected {shape:?}");
        }
        // SAFETY: `bytes` 正好是 `shape` 那么多个 f32（检查点核对过）；MLX 在构造时复制一份，不要求对齐。
        let raw = unsafe { Array::from_raw_data(bytes.as_ptr().cast(), shape, Dtype::Float32) };
        let mut value = raw.as_dtype(self.dtype)?;
        if !axes.is_empty() {
            // 换轴后经一次摊平存成连续的，卷积就不用每次整理。
            let permuted = value.transpose_axes(axes)?;
            value = permuted.reshape(&[-1])?.reshape(permuted.shape())?;
        }
        value.eval()?;
        self.unused.borrow_mut().remove(name);
        Ok(value)
    }

    /// 建完模型后调用：还有没取走的说明结构与权重对不上。
    pub fn finish(self) -> Result<()> {
        let unused = self.unused.into_inner();
        if let Some(first) = unused.first() {
            bail!("{} weights are unused, for example {first}", unused.len());
        }
        Ok(())
    }

    pub fn linear(&self, name: &str, input: i32, output: i32, bias: bool) -> Result<Linear> {
        let weight = self.take_permuted(&format!("{name}.weight"), &[output, input], &[1, 0])?;
        let bias = bias.then(|| self.take(&format!("{name}.bias"), &[output])).transpose()?;
        Ok(Linear { weight, bias })
    }

    pub fn rms_norm(&self, name: &str, dim: i32, eps: f32) -> Result<RmsNorm> {
        let weight = self.take(&format!("{name}.weight"), &[dim])?;
        Ok(RmsNorm { weight, eps })
    }

    pub fn layer_norm(&self, name: &str, dim: i32) -> Result<LayerNorm> {
        Ok(LayerNorm {
            weight: self.take(&format!("{name}.weight"), &[dim])?,
            bias: self.take(&format!("{name}.bias"), &[dim])?,
        })
    }

    /// 沿序列的深度卷积（每个通道一个核）。
    pub fn depthwise(&self, name: &str, dim: i32, kernel: i32, stride: i32) -> Result<Depthwise> {
        Ok(Depthwise {
            weight: self.take_permuted(&format!("{name}.weight"), &[dim, 1, kernel], &[0, 2, 1])?,
            bias: self.take(&format!("{name}.bias"), &[dim])?,
            stride,
            padding: kernel / 2,
        })
    }

    pub fn conv2d(&self, name: &str, input: i32, output: i32, kernel: (i32, i32), stride: (i32, i32), padding: i32) -> Result<Conv2d> {
        Ok(Conv2d {
            weight: self.take_permuted(&format!("{name}.weight"), &[output, input, kernel.0, kernel.1], &[0, 2, 3, 1])?,
            bias: self.take(&format!("{name}.bias"), &[output])?,
            stride,
            padding,
        })
    }
}

pub struct Linear {
    /// 存成转置的 `[输入, 输出]`。
    weight: Array,
    bias: Option<Array>,
}

impl Linear {
    pub fn forward(&self, x: &Array) -> Result<Array> {
        Ok(match &self.bias {
            Some(bias) => ops::addmm(bias, x, &self.weight, None, None)?,
            None => ops::matmul(x, &self.weight)?,
        })
    }
}

pub struct RmsNorm {
    weight: Array,
    eps: f32,
}

impl RmsNorm {
    pub fn forward(&self, x: &Array) -> Result<Array> {
        Ok(fast::rms_norm(x, &self.weight, self.eps)?)
    }
}

pub struct LayerNorm {
    weight: Array,
    bias: Array,
}

impl LayerNorm {
    pub fn forward(&self, x: &Array) -> Result<Array> {
        Ok(fast::layer_norm(x, &self.weight, &self.bias, 1e-5)?)
    }
}

pub struct Depthwise {
    weight: Array,
    bias: Array,
    stride: i32,
    padding: i32,
}

impl Depthwise {
    /// `[批, 长度, 通道]`。
    pub fn forward(&self, x: &Array) -> Result<Array> {
        let groups = self.weight.dim(0);
        Ok(ops::conv1d(x, &self.weight, self.stride, self.padding, None, groups)?.add(&self.bias)?)
    }
}

pub struct Conv2d {
    weight: Array,
    bias: Array,
    stride: (i32, i32),
    padding: i32,
}

impl Conv2d {
    /// `[批, 高, 宽, 通道]`。
    pub fn forward(&self, x: &Array) -> Result<Array> {
        Ok(ops::conv2d(x, &self.weight, self.stride, (self.padding, self.padding), None, None)?.add(&self.bias)?)
    }
}
