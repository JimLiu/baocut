//! GGUF 单文件的只读解析（Haas 的模型文件，`third-intelligence/Haas-ASR` 的 `ondevice/gguf/convert.py` 写出）：元数据键值、张量表，
//! 以及把 F32 / F16 / Q8_0 张量读成 f32。文件整份 mmap，张量数据不复制，按需取原始字节（candle 直接拿 Q8_0 块建量化张量，MLX 换成
//! 自己的 8 位仿射量化）。
//!
//! 只认 GGUF v2 / v3（小端）。每个张量的数据都核对过落在文件里，读坏文件时报错而不是越界。

use std::collections::HashMap;
use std::fs::File;
use std::path::Path;

use anyhow::{Context, Result, bail, ensure};
use memmap2::Mmap;

/// 元数据或张量维度里能出现的上限：远大于任何真实模型，挡住坏文件里的天文数字。
const MAX_COUNT: u64 = 1 << 24;
const MAX_DIMS: usize = 4;

/// 本模块认的张量存储类型（ggml 的类型号）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GgmlType {
    F32,
    F16,
    /// 每块 32 个值：f16 的比例 `d` + 32 个 i8，`w = d · q`。
    Q8_0,
}

/// Q8_0 一块的值个数与字节数。
pub const Q8_0_BLOCK: usize = 32;
pub const Q8_0_BLOCK_BYTES: usize = 34;

impl GgmlType {
    fn from_id(id: u32) -> Option<Self> {
        match id {
            0 => Some(Self::F32),
            1 => Some(Self::F16),
            8 => Some(Self::Q8_0),
            _ => None,
        }
    }

    /// `elements` 个值占的字节数；块类型要求能整除块长。
    pub fn bytes_for(self, elements: u64) -> Option<u64> {
        match self {
            Self::F32 => elements.checked_mul(4),
            Self::F16 => elements.checked_mul(2),
            Self::Q8_0 => (elements % Q8_0_BLOCK as u64 == 0).then(|| elements / Q8_0_BLOCK as u64 * Q8_0_BLOCK_BYTES as u64),
        }
    }
}

/// 元数据的值。
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Int(i64),
    Float(f64),
    Bool(bool),
    Str(String),
    Array(Vec<Value>),
}

/// 一个张量：维度按 ggml 的次序（`dims[0]` 变化最快，与 NumPy 的形状相反）。
#[derive(Debug, Clone)]
pub struct TensorInfo {
    pub name: String,
    pub dims: Vec<usize>,
    pub dtype: GgmlType,
    /// 相对整个文件的字节偏移。
    offset: usize,
    bytes: usize,
}

impl TensorInfo {
    pub fn elements(&self) -> usize {
        self.dims.iter().product()
    }
}

pub struct GgufFile {
    map: Mmap,
    kv: HashMap<String, Value>,
    tensors: HashMap<String, TensorInfo>,
}

impl GgufFile {
    pub fn open(path: &Path) -> Result<Self> {
        let file = File::open(path).with_context(|| format!("cannot open {}", path.display()))?;
        // SAFETY: 模型文件装好后不再改写（模型目录按清单校验，Worker 只读）；映射在 `GgufFile` 存活期间有效。
        let map = unsafe { Mmap::map(&file) }.with_context(|| format!("cannot map {}", path.display()))?;
        Self::parse(map)
    }

    fn parse(map: Mmap) -> Result<Self> {
        let mut reader = Reader { bytes: &map, at: 0 };
        ensure!(reader.take(4)? == b"GGUF", "not a GGUF file");
        let version = reader.u32()?;
        ensure!(matches!(version, 2 | 3), "unsupported GGUF version {version}");
        let tensor_count = reader.count()?;
        let kv_count = reader.count()?;
        let mut kv = HashMap::new();
        for _ in 0..kv_count {
            let key = reader.string()?;
            let kind = reader.u32()?;
            let value = reader.value(kind, 0)?;
            kv.insert(key, value);
        }
        let mut infos = Vec::new();
        for _ in 0..tensor_count {
            let name = reader.string()?;
            let rank = reader.u32()? as usize;
            ensure!((1..=MAX_DIMS).contains(&rank), "tensor {name} has rank {rank}");
            let mut dims = Vec::with_capacity(rank);
            for _ in 0..rank {
                dims.push(reader.count()? as usize);
            }
            let type_id = reader.u32()?;
            let dtype = GgmlType::from_id(type_id).with_context(|| format!("tensor {name} has unsupported ggml type {type_id}"))?;
            let offset = reader.u64()?;
            infos.push((name, dims, dtype, offset));
        }
        let alignment = match kv.get("general.alignment") {
            Some(Value::Int(value)) if *value > 0 && (*value as u64).is_power_of_two() => *value as usize,
            Some(_) => bail!("general.alignment must be a power of two"),
            None => 32,
        };
        let data_start = reader.at.div_ceil(alignment) * alignment;
        let mut tensors = HashMap::new();
        for (name, dims, dtype, offset) in infos {
            // 张量数据按 `general.alignment` 对齐（GGUF 的规定）；candle 直接按块类型读原始字节，没对齐的不收。
            ensure!(offset % alignment as u64 == 0, "tensor {name} is not aligned to {alignment} bytes");
            let elements = dims.iter().try_fold(1u64, |acc, &dim| acc.checked_mul(dim as u64));
            let bytes = elements.and_then(|count| dtype.bytes_for(count));
            let Some(bytes) = bytes else {
                bail!("tensor {name} has a size that does not fit its type");
            };
            let start = (data_start as u64).checked_add(offset);
            let end = start.and_then(|start| start.checked_add(bytes));
            match (start, end) {
                (Some(start), Some(end)) if end <= map.len() as u64 => {
                    let info = TensorInfo {
                        name: name.clone(),
                        dims,
                        dtype,
                        offset: start as usize,
                        bytes: bytes as usize,
                    };
                    ensure!(tensors.insert(name.clone(), info).is_none(), "duplicate tensor {name}");
                }
                _ => bail!("truncated GGUF file: tensor {name} runs past the end of the file"),
            }
        }
        Ok(Self { map, kv, tensors })
    }

    pub fn value(&self, key: &str) -> Option<&Value> {
        self.kv.get(key)
    }

    pub fn tensor(&self, name: &str) -> Result<&TensorInfo> {
        self.tensors.get(name).with_context(|| format!("missing tensor {name}"))
    }

    pub fn has_tensor(&self, name: &str) -> bool {
        self.tensors.contains_key(name)
    }

    /// 张量的原始字节（按它的存储类型）。
    pub fn raw(&self, info: &TensorInfo) -> &[u8] {
        &self.map[info.offset..info.offset + info.bytes]
    }

    /// 张量读成 f32（F32 原样，F16 与 Q8_0 反量化），并核对形状（ggml 次序）。
    pub fn f32s(&self, name: &str, dims: &[usize]) -> Result<Vec<f32>> {
        let info = self.tensor(name)?;
        ensure!(info.dims == dims, "tensor {name} has shape {:?}, expected {dims:?}", info.dims);
        Ok(to_f32(info.dtype, self.raw(info)))
    }

    /// 在主机上算的张量（前端、预测网络、联合网络）：F32 或 F16，恰好 `count` 个值。与上游一样只核对个数，不核对维度的划分。
    pub fn host_f32s(&self, name: &str, count: usize) -> Result<Vec<f32>> {
        let info = self.tensor(name)?;
        ensure!(
            info.elements() == count,
            "tensor {name} has {} values, expected {count}",
            info.elements()
        );
        ensure!(
            matches!(info.dtype, GgmlType::F32 | GgmlType::F16),
            "tensor {name} is stored as {:?}, expected F32 or F16",
            info.dtype
        );
        Ok(to_f32(info.dtype, self.raw(info)))
    }

    // ---- 元数据 ----

    pub fn int(&self, key: &str) -> Result<i64> {
        match self.value(key) {
            Some(Value::Int(value)) => Ok(*value),
            Some(_) => bail!("metadata key {key} is not an integer"),
            None => bail!("missing metadata key {key}"),
        }
    }

    /// 1 到 `max` 之间的整数。
    pub fn positive(&self, key: &str, max: i64) -> Result<usize> {
        let value = self.int(key)?;
        ensure!(
            (1..=max).contains(&value),
            "metadata key {key} must be from 1 to {max}, got {value}"
        );
        Ok(value as usize)
    }

    pub fn float(&self, key: &str) -> Result<f64> {
        match self.value(key) {
            Some(Value::Float(value)) => Ok(*value),
            Some(Value::Int(value)) => Ok(*value as f64),
            Some(_) => bail!("metadata key {key} is not a number"),
            None => bail!("missing metadata key {key}"),
        }
    }

    pub fn bool(&self, key: &str) -> Result<bool> {
        match self.value(key) {
            Some(Value::Bool(value)) => Ok(*value),
            Some(_) => bail!("metadata key {key} is not a bool"),
            None => bail!("missing metadata key {key}"),
        }
    }

    pub fn optional_bool(&self, key: &str) -> Result<Option<bool>> {
        match self.value(key) {
            None => Ok(None),
            Some(_) => self.bool(key).map(Some),
        }
    }

    pub fn str(&self, key: &str) -> Result<&str> {
        match self.value(key) {
            Some(Value::Str(value)) => Ok(value),
            Some(_) => bail!("metadata key {key} is not a string"),
            None => bail!("missing metadata key {key}"),
        }
    }

    pub fn optional_str(&self, key: &str) -> Result<Option<&str>> {
        match self.value(key) {
            None => Ok(None),
            Some(_) => self.str(key).map(Some),
        }
    }

    pub fn ints(&self, key: &str) -> Result<Vec<i64>> {
        self.array(key)?
            .iter()
            .map(|value| match value {
                Value::Int(value) => Ok(*value),
                _ => bail!("metadata key {key} is not an integer array"),
            })
            .collect()
    }

    pub fn floats(&self, key: &str) -> Result<Vec<f32>> {
        self.array(key)?
            .iter()
            .map(|value| match value {
                Value::Float(value) => Ok(*value as f32),
                Value::Int(value) => Ok(*value as f32),
                _ => bail!("metadata key {key} is not a number array"),
            })
            .collect()
    }

    pub fn strs(&self, key: &str) -> Result<Vec<String>> {
        self.array(key)?
            .iter()
            .map(|value| match value {
                Value::Str(value) => Ok(value.clone()),
                _ => bail!("metadata key {key} is not a string array"),
            })
            .collect()
    }

    fn array(&self, key: &str) -> Result<&[Value]> {
        match self.value(key) {
            Some(Value::Array(values)) => Ok(values),
            Some(_) => bail!("metadata key {key} is not an array"),
            None => bail!("missing metadata key {key}"),
        }
    }
}

/// 原始字节按存储类型读成 f32。
pub fn to_f32(dtype: GgmlType, raw: &[u8]) -> Vec<f32> {
    match dtype {
        GgmlType::F32 => raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect(),
        GgmlType::F16 => raw.chunks_exact(2).map(|b| f16_to_f32(u16::from_le_bytes([b[0], b[1]]))).collect(),
        GgmlType::Q8_0 => {
            let mut out = Vec::with_capacity(raw.len() / Q8_0_BLOCK_BYTES * Q8_0_BLOCK);
            for block in raw.chunks_exact(Q8_0_BLOCK_BYTES) {
                let d = f16_to_f32(u16::from_le_bytes([block[0], block[1]]));
                out.extend(block[2..].iter().map(|&q| d * f32::from(q as i8)));
            }
            out
        }
    }
}

/// IEEE 754 半精度 → 单精度（精确，含次正规数、无穷与 NaN）。
pub fn f16_to_f32(bits: u16) -> f32 {
    let sign = u32::from(bits >> 15) << 31;
    let exponent = u32::from((bits >> 10) & 0x1f);
    let mantissa = u32::from(bits & 0x3ff);
    let value = match (exponent, mantissa) {
        (0, 0) => sign,
        (0, _) => {
            // 次正规数：规格化到 f32。
            let shift = mantissa.leading_zeros() - 21;
            let mantissa = (mantissa << shift) & 0x3ff;
            sign | ((127 - 15 + 1 - shift) << 23) | (mantissa << 13)
        }
        (0x1f, _) => sign | 0x7f80_0000 | (mantissa << 13),
        _ => sign | ((exponent + 127 - 15) << 23) | (mantissa << 13),
    };
    f32::from_bits(value)
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8]> {
        let end = self.at.checked_add(count).filter(|&end| end <= self.bytes.len());
        let Some(end) = end else {
            bail!("truncated GGUF header");
        };
        let slice = &self.bytes[self.at..end];
        self.at = end;
        Ok(slice)
    }

    fn u32(&mut self) -> Result<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn u64(&mut self) -> Result<u64> {
        let b = self.take(8)?;
        Ok(u64::from_le_bytes(b.try_into().expect("8 bytes")))
    }

    fn count(&mut self) -> Result<u64> {
        let count = self.u64()?;
        ensure!(count <= MAX_COUNT, "GGUF count {count} is out of range");
        Ok(count)
    }

    fn string(&mut self) -> Result<String> {
        let length = self.count()? as usize;
        Ok(String::from_utf8_lossy(self.take(length)?).into_owned())
    }

    fn value(&mut self, kind: u32, depth: usize) -> Result<Value> {
        let value = match kind {
            0 => Value::Int(i64::from(self.take(1)?[0])),
            1 => Value::Int(i64::from(self.take(1)?[0] as i8)),
            2 => Value::Int(i64::from(u16::from_le_bytes(self.take(2)?.try_into().expect("2 bytes")))),
            3 => Value::Int(i64::from(i16::from_le_bytes(self.take(2)?.try_into().expect("2 bytes")))),
            4 => Value::Int(i64::from(self.u32()?)),
            5 => Value::Int(i64::from(self.u32()? as i32)),
            6 => Value::Float(f64::from(f32::from_bits(self.u32()?))),
            7 => Value::Bool(self.take(1)?[0] != 0),
            8 => Value::Str(self.string()?),
            9 => {
                ensure!(depth < 2, "nested GGUF arrays are too deep");
                let element = self.u32()?;
                let count = self.count()?;
                let mut values = Vec::with_capacity(count.min(4096) as usize);
                for _ in 0..count {
                    values.push(self.value(element, depth + 1)?);
                }
                Value::Array(values)
            }
            10 => Value::Int(i64::try_from(self.u64()?).context("GGUF u64 value is out of range")?),
            11 => Value::Int(self.u64()? as i64),
            12 => Value::Float(f64::from_bits(self.u64()?)),
            _ => bail!("unknown GGUF value type {kind}"),
        };
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_half_precision_exactly() {
        assert_eq!(f16_to_f32(0x0000), 0.0);
        assert_eq!(f16_to_f32(0x3c00), 1.0);
        assert_eq!(f16_to_f32(0xc000), -2.0);
        assert_eq!(f16_to_f32(0x7bff), 65504.0);
        assert_eq!(f16_to_f32(0x0001), 2f32.powi(-24));
        assert_eq!(f16_to_f32(0x03ff), 1023.0 * 2f32.powi(-24));
        assert!(f16_to_f32(0x7c00).is_infinite());
        assert!(f16_to_f32(0x7e00).is_nan());
    }

    #[test]
    fn dequantizes_q8_0_blocks() {
        let mut block = vec![0u8; Q8_0_BLOCK_BYTES];
        block[..2].copy_from_slice(&0x3800u16.to_le_bytes()); // d = 0.5
        block[2] = 4;
        block[3] = (-6i8) as u8;
        let values = to_f32(GgmlType::Q8_0, &block);
        assert_eq!(values.len(), 32);
        assert_eq!(&values[..3], &[2.0, -3.0, 0.0]);
    }

    /// 手写一个最小的 GGUF：一个键、一个 F32 张量；对齐到 32 字节。
    #[test]
    fn parses_a_minimal_file() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"GGUF");
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(&1u64.to_le_bytes());
        bytes.extend_from_slice(&1u64.to_le_bytes());
        let key = b"haas.vocab_size";
        bytes.extend_from_slice(&(key.len() as u64).to_le_bytes());
        bytes.extend_from_slice(key);
        bytes.extend_from_slice(&4u32.to_le_bytes());
        bytes.extend_from_slice(&3072u32.to_le_bytes());
        let name = b"w";
        bytes.extend_from_slice(&(name.len() as u64).to_le_bytes());
        bytes.extend_from_slice(name);
        bytes.extend_from_slice(&2u32.to_le_bytes());
        bytes.extend_from_slice(&2u64.to_le_bytes());
        bytes.extend_from_slice(&1u64.to_le_bytes());
        bytes.extend_from_slice(&0u32.to_le_bytes());
        bytes.extend_from_slice(&0u64.to_le_bytes());
        while bytes.len() % 32 != 0 {
            bytes.push(0);
        }
        for value in [1.5f32, -2.0] {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tiny.gguf");
        std::fs::write(&path, &bytes).unwrap();
        let file = GgufFile::open(&path).unwrap();
        assert_eq!(file.int("haas.vocab_size").unwrap(), 3072);
        assert_eq!(file.f32s("w", &[2, 1]).unwrap(), vec![1.5, -2.0]);
        assert!(file.f32s("w", &[1, 2]).is_err());

        // 截断的数据被拒绝。
        std::fs::write(&path, &bytes[..bytes.len() - 1]).unwrap();
        assert!(GgufFile::open(&path).is_err());
    }
}
