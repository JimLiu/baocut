//! GroovaMusic 的四个 transformer 共用的一个实现：主语言模型与残差语言模型（因果、带 KV cache）、音频特征编码器（双向）与
//! 流匹配头（双向，前几层带掩码）。都是 pre-norm、RMSNorm、SiLU 门控 MLP；差别只在头数、偏置（跟着权重走）与有没有 RoPE。
//!
//! 移植自 GroovaMusic（Copyright 2026 Ant Group，GroovaMusic Academic Research License，仅限非商业学术研究）的
//! `groova/model/{transformer,qwen,encoder}.py`。
//! 修改：以 Rust 与 MLX 重写；四份实现合成一份，注意力用 MLX 的融合算子。许可全文见 `crates/model-runtime/licenses/groovamusic.txt`。

use anyhow::Result;
use mlx_rs::fast::{self, ScaledDotProductAttentionMask};
use mlx_rs::nn::silu;
use mlx_rs::{Array, Dtype};
use std::path::Path;

use crate::backend::mlx::qwen3::{KvCache, Projection, RmsNorm, WeightStore};
use crate::backend::mlx::runtime::load_safetensors_filtered_deferred;

const RMS_EPS: f32 = 1e-6;
/// 投影不量化：8 位在 M5 Max 上只快 7%，省 2 GB。
const UNQUANTIZED: (i32, i32) = (64, 0);

/// 权重用什么精度算。检查点是 fp32，上游按 bf16 跑。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Precision {
    /// 只给对拍测试用。
    #[cfg(test)]
    F32,
    Bf16,
}

impl Precision {
    pub fn dtype(self) -> Dtype {
        match self {
            #[cfg(test)]
            Self::F32 => Dtype::Float32,
            Self::Bf16 => Dtype::Bfloat16,
        }
    }
}

/// 逐张量读进来并转成目标类型。检查点 11.9 GB（fp32）：整份读完再转会让加载峰值到两倍以上，所以一次只留一个原始张量。
pub fn load_weights(file: &Path, precision: Precision) -> Result<WeightStore> {
    let mut raw = load_safetensors_filtered_deferred(&[file], |_| true)?;
    let mut keys: Vec<String> = raw.keys().cloned().collect();
    keys.sort();
    for key in keys {
        let value = raw.remove(&key).expect("key from map").as_dtype(precision.dtype())?;
        value.eval()?;
        raw.insert(key, value);
    }
    WeightStore::from_arrays(raw)
}

#[derive(Debug, Clone, Copy)]
pub struct StackConfig {
    pub layers: usize,
    pub heads: i32,
    pub kv_heads: i32,
    pub head_dim: i32,
    /// `None` 没有位置编码（残差语言模型）。
    pub rope_theta: Option<f32>,
}

/// 注意力能看到哪些位置。
#[derive(Clone, Copy)]
pub enum Attend<'a> {
    Causal,
    Full,
    /// 前 `.0` 层用掩码（`true` 可见），其余层全可见。
    MaskedUntil(usize, &'a Array),
}

impl<'a> Attend<'a> {
    fn mask(self, layer: usize, tokens: i32) -> Option<ScaledDotProductAttentionMask<'a>> {
        match self {
            // 单个 token 接在 KV cache 之后，天然只看得到前面的。
            Self::Causal => (tokens > 1).then_some(ScaledDotProductAttentionMask::Causal),
            Self::Full => None,
            Self::MaskedUntil(until, mask) => (layer < until).then_some(ScaledDotProductAttentionMask::Array(mask)),
        }
    }
}

struct Layer {
    q: Projection,
    k: Projection,
    v: Projection,
    o: Projection,
    gate: Projection,
    up: Projection,
    down: Projection,
    attention_norm: RmsNorm,
    mlp_norm: RmsNorm,
}

impl Layer {
    fn load(store: &mut WeightStore, prefix: &str) -> Result<Self> {
        let (group, bits) = UNQUANTIZED;
        let mut projection = |name: &str| Projection::load(store, &format!("{prefix}.{name}"), group, bits);
        Ok(Self {
            q: projection("self_attn.q_proj")?,
            k: projection("self_attn.k_proj")?,
            v: projection("self_attn.v_proj")?,
            o: projection("self_attn.o_proj")?,
            gate: projection("mlp.gate_proj")?,
            up: projection("mlp.up_proj")?,
            down: projection("mlp.down_proj")?,
            attention_norm: RmsNorm::load(store, &format!("{prefix}.input_layernorm"), RMS_EPS)?,
            mlp_norm: RmsNorm::load(store, &format!("{prefix}.post_attention_layernorm"), RMS_EPS)?,
        })
    }

    fn forward(
        &self,
        config: &StackConfig,
        x: &Array,
        mask: Option<ScaledDotProductAttentionMask<'_>>,
        cache: Option<&mut KvCache>,
    ) -> Result<Array> {
        let (batch, tokens) = (x.dim(0), x.dim(1));
        let normed = self.attention_norm.forward(x)?;
        let split = |y: Array, heads: i32| -> Result<Array> {
            Ok(y.reshape(&[batch, tokens, heads, config.head_dim])?.transpose_axes(&[0, 2, 1, 3])?)
        };
        let mut q = split(self.q.forward(&normed)?, config.heads)?;
        let mut k = split(self.k.forward(&normed)?, config.kv_heads)?;
        let mut v = split(self.v.forward(&normed)?, config.kv_heads)?;
        if let Some(theta) = config.rope_theta {
            let offset = cache.as_ref().map_or(0, |cache| cache.offset());
            q = fast::rope(&q, config.head_dim, false, theta, 1.0, offset, None)?;
            k = fast::rope(&k, config.head_dim, false, theta, 1.0, offset, None)?;
        }
        if let Some(cache) = cache {
            (k, v) = cache.update(k, v)?;
        }
        let scale = (config.head_dim as f32).sqrt().recip();
        let attended = fast::scaled_dot_product_attention(&q, &k, &v, scale, mask, None)?;
        let merged = attended
            .transpose_axes(&[0, 2, 1, 3])?
            .reshape(&[batch, tokens, config.heads * config.head_dim])?;
        let x = x.add(&self.o.forward(&merged)?)?;
        let normed = self.mlp_norm.forward(&x)?;
        let gated = silu(self.gate.forward(&normed)?)?.multiply(&self.up.forward(&normed)?)?;
        Ok(x.add(&self.down.forward(&gated)?)?)
    }
}

pub struct Stack {
    layers: Vec<Layer>,
    norm: RmsNorm,
    config: StackConfig,
}

impl Stack {
    pub fn load(store: &mut WeightStore, prefix: &str, config: StackConfig) -> Result<Self> {
        let layers = (0..config.layers)
            .map(|index| Layer::load(store, &format!("{prefix}.layers.{index}")))
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            layers,
            norm: RmsNorm::load(store, &format!("{prefix}.norm"), RMS_EPS)?,
            config,
        })
    }

    /// 一次算完、不留状态。`x` 是 `[B, S, hidden]`，返回末层归一化之后的同形状数组。
    pub fn forward(&self, x: &Array, attend: Attend<'_>) -> Result<Array> {
        let mut x = x.clone();
        for (index, layer) in self.layers.iter().enumerate() {
            x = layer.forward(&self.config, &x, attend.mask(index, x.dim(1)), None)?;
        }
        self.norm.forward(&x)
    }

    pub fn new_cache(&self) -> Vec<KvCache> {
        self.layers.iter().map(|_| KvCache::new()).collect()
    }

    /// 因果地接在 `cache` 之后算 `x`（`[1, S, hidden]`）。
    pub fn step(&self, x: &Array, cache: &mut [KvCache]) -> Result<Array> {
        let mut x = x.clone();
        for (index, (layer, cache)) in self.layers.iter().zip(cache).enumerate() {
            x = layer.forward(&self.config, &x, Attend::Causal.mask(index, x.dim(1)), Some(cache))?;
        }
        self.norm.forward(&x)
    }
}
