//! 只读的 PyTorch 检查点（`torch.save` 的 zip 格式，`.pt`）：不执行 pickle，只认状态字典用得到的那几种操作。
//!
//! 有的上游只发布 `.pt`（Stem Fission）。pickle 能在读取时运行任意代码，所以这里不是通用的 pickle 解释器：操作码与
//! 全局名走白名单（`torch._utils._rebuild_tensor_v2`、`torch.FloatStorage`、`collections.OrderedDict`），别的一律报错，
//! 也从不按名字调用任何东西。只支持小端、未压缩、连续存放的 f32 张量；偏移与长度都核对过再切片。
//! 文件用 mmap，张量按需取字节，不整份读进内存。

use anyhow::{Context, Result, bail, ensure};
use memmap2::Mmap;
use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::path::Path;
use std::rc::Rc;

/// 一个 f32 张量在文件里的位置。
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    shape: Vec<usize>,
    start: usize,
    bytes: usize,
}

/// 打开的检查点：张量名 → 形状与字节。
pub struct TorchCheckpoint {
    map: Mmap,
    tensors: BTreeMap<String, Entry>,
}

impl TorchCheckpoint {
    pub fn open(path: &Path) -> Result<Self> {
        let file = File::open(path).context("opening the checkpoint")?;
        // SAFETY: 模型文件安装后不再改写；映射只读，随结构体释放。
        let map = unsafe { Mmap::map(&file) }.context("mapping the checkpoint")?;
        let tensors = parse(&map)?;
        Ok(Self { map, tensors })
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.tensors.keys().map(String::as_str)
    }

    /// 张量的形状与小端 f32 字节（起点不保证按 4 对齐）。
    pub fn tensor(&self, name: &str) -> Option<(&[usize], &[u8])> {
        let entry = self.tensors.get(name)?;
        Some((&entry.shape, &self.map[entry.start..entry.start + entry.bytes]))
    }
}

fn parse(data: &[u8]) -> Result<BTreeMap<String, Entry>> {
    let members = zip_members(data)?;
    let pickle_name = members
        .keys()
        .find(|name| name.ends_with("/data.pkl"))
        .context("the checkpoint has no data.pkl")?;
    let root = pickle_name.trim_end_matches("data.pkl");
    if let Some(&(start, size)) = members.get(&format!("{root}byteorder")) {
        ensure!(&data[start..start + size] == b"little", "the checkpoint is not little-endian");
    }
    let (start, size) = members[pickle_name];
    let mut tensors = BTreeMap::new();
    for (name, tensor) in read_state_dict(&data[start..start + size])? {
        let &(start, size) = members
            .get(&format!("{root}data/{}", tensor.storage))
            .with_context(|| format!("{name} points to a missing storage"))?;
        let mut expected = 1_usize;
        for (&length, &stride) in tensor.shape.iter().zip(&tensor.strides).rev() {
            ensure!(length <= 1 || stride == expected, "{name} is not contiguous");
            expected = expected.checked_mul(length).context("tensor size overflows")?;
        }
        let bytes = expected.checked_mul(4).context("tensor size overflows")?;
        let offset = tensor.offset.checked_mul(4).context("tensor offset overflows")?;
        ensure!(
            offset.checked_add(bytes).is_some_and(|end| end <= size),
            "{name} reaches past its storage"
        );
        let entry = Entry {
            shape: tensor.shape,
            start: start + offset,
            bytes,
        };
        ensure!(tensors.insert(name.clone(), entry).is_none(), "duplicate tensor {name}");
    }
    Ok(tensors)
}

// ---- zip ----

fn bytes(data: &[u8], at: usize, count: usize) -> Result<&[u8]> {
    at.checked_add(count)
        .and_then(|end| data.get(at..end))
        .context("the checkpoint is truncated")
}

fn u16_at(data: &[u8], at: usize) -> Result<usize> {
    Ok(u16::from_le_bytes(bytes(data, at, 2)?.try_into()?).into())
}

fn u32_at(data: &[u8], at: usize) -> Result<usize> {
    Ok(u32::from_le_bytes(bytes(data, at, 4)?.try_into()?) as usize)
}

fn u64_at(data: &[u8], at: usize) -> Result<usize> {
    usize::try_from(u64::from_le_bytes(bytes(data, at, 8)?.try_into()?)).context("offset overflows")
}

/// 每个成员的数据起点与大小（只收未压缩的）。大小与偏移超过 32 位时在 zip64 的附加字段里。
fn zip_members(data: &[u8]) -> Result<HashMap<String, (usize, usize)>> {
    const END: &[u8] = b"PK\x05\x06";
    const END_SIZE: usize = 22;
    ensure!(data.len() >= END_SIZE, "not a PyTorch zip checkpoint");
    // 结尾记录之后最多 64 KiB 注释。
    let lowest = data.len().saturating_sub(END_SIZE + usize::from(u16::MAX));
    let end = (lowest..=data.len() - END_SIZE)
        .rev()
        .find(|&at| &data[at..at + 4] == END)
        .context("not a PyTorch zip checkpoint")?;
    let (mut count, mut at) = (u16_at(data, end + 10)?, u32_at(data, end + 16)?);
    if end >= 20 && bytes(data, end - 20, 4)? == b"PK\x06\x07" {
        let end64 = u64_at(data, end - 20 + 8)?;
        ensure!(bytes(data, end64, 4)? == b"PK\x06\x06", "bad zip64 directory");
        (count, at) = (u64_at(data, end64 + 32)?, u64_at(data, end64 + 48)?);
    }

    let mut members = HashMap::new();
    for _ in 0..count {
        ensure!(bytes(data, at, 4)? == b"PK\x01\x02", "bad zip directory");
        let method = u16_at(data, at + 10)?;
        let mut size = u32_at(data, at + 24)?;
        let (name_length, extra_length, comment_length) = (u16_at(data, at + 28)?, u16_at(data, at + 30)?, u16_at(data, at + 32)?);
        let mut header = u32_at(data, at + 42)?;
        let compressed = u32_at(data, at + 20)?;
        let name = std::str::from_utf8(bytes(data, at + 46, name_length)?)?.to_owned();
        let extra = bytes(data, at + 46 + name_length, extra_length)?;
        let mut field = 0;
        while field + 4 <= extra.len() {
            let (id, length) = (u16_at(extra, field)?, u16_at(extra, field + 2)?);
            if id == 1 {
                let mut value = field + 4;
                // 依次只列出在主记录里写成全 1 的那几项。
                if size == u32::MAX as usize {
                    size = u64_at(extra, value)?;
                    value += 8;
                }
                if compressed == u32::MAX as usize {
                    value += 8;
                }
                if header == u32::MAX as usize {
                    header = u64_at(extra, value)?;
                }
            }
            field += 4 + length;
        }
        ensure!(method == 0, "{name} is compressed");
        ensure!(bytes(data, header, 4)? == b"PK\x03\x04", "bad zip entry {name}");
        let start = header + 30 + u16_at(data, header + 26)? + u16_at(data, header + 28)?;
        bytes(data, start, size)?;
        ensure!(members.insert(name.clone(), (start, size)).is_none(), "duplicate zip entry {name}");
        at += 46 + name_length + extra_length + comment_length;
    }
    Ok(members)
}

// ---- pickle ----

#[derive(Debug, Clone)]
struct RawTensor {
    storage: Rc<str>,
    offset: usize,
    shape: Vec<usize>,
    strides: Vec<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Global {
    RebuildTensor,
    FloatStorage,
    OrderedDict,
}

#[derive(Debug, Clone)]
enum Value {
    Mark,
    Bool,
    Int(i64),
    Text(Rc<str>),
    Tuple(Rc<Vec<Value>>),
    Global(Global),
    /// `torch.FloatStorage` 的键（zip 里的 `data/<键>`）。
    Storage(Rc<str>),
    Tensor(Rc<RawTensor>),
    Dict,
}

impl Value {
    fn size(&self) -> Result<usize> {
        match self {
            Self::Int(value) => usize::try_from(*value).context("negative size in the checkpoint"),
            _ => bail!("expected an integer in the checkpoint"),
        }
    }

    fn sizes(&self) -> Result<Vec<usize>> {
        match self {
            Self::Tuple(values) => values.iter().map(Self::size).collect(),
            _ => bail!("expected a tuple in the checkpoint"),
        }
    }
}

/// 读一个顶层是 `{名字: 张量}` 的 pickle。
fn read_state_dict(data: &[u8]) -> Result<Vec<(String, RawTensor)>> {
    let mut stack: Vec<Value> = Vec::new();
    let mut memo: HashMap<usize, Value> = HashMap::new();
    let mut tensors = Vec::new();
    let mut at = 0;
    let underflow = "malformed pickle: stack underflow";
    loop {
        let op = bytes(data, at, 1)?[0];
        at += 1;
        match op {
            // PROTO
            0x80 => at += 1,
            b'}' => stack.push(Value::Dict),
            b'(' => stack.push(Value::Mark),
            b')' => stack.push(Value::Tuple(Rc::default())),
            0x88 | 0x89 => stack.push(Value::Bool),
            b'K' => {
                stack.push(Value::Int(bytes(data, at, 1)?[0].into()));
                at += 1;
            }
            b'M' => {
                stack.push(Value::Int(u16_at(data, at)? as i64));
                at += 2;
            }
            b'J' => {
                stack.push(Value::Int(i32::from_le_bytes(bytes(data, at, 4)?.try_into()?).into()));
                at += 4;
            }
            // LONG1：超过 32 位的整数。
            0x8a => {
                let length = usize::from(bytes(data, at, 1)?[0]);
                ensure!((1..=8).contains(&length), "unsupported integer in the checkpoint");
                let digits = bytes(data, at + 1, length)?;
                let fill = if digits[length - 1] & 0x80 != 0 { 0xff } else { 0 };
                let mut wide = [fill; 8];
                wide[..length].copy_from_slice(digits);
                stack.push(Value::Int(i64::from_le_bytes(wide)));
                at += 1 + length;
            }
            b'X' => {
                let length = u32_at(data, at)?;
                let text = std::str::from_utf8(bytes(data, at + 4, length)?)?;
                stack.push(Value::Text(text.into()));
                at += 4 + length;
            }
            b'c' => {
                let mut line = || -> Result<&str> {
                    let rest = data.get(at..).unwrap_or_default();
                    let length = rest.iter().position(|&b| b == b'\n').context("malformed pickle")?;
                    at += length + 1;
                    Ok(std::str::from_utf8(&rest[..length])?)
                };
                let (module, name) = (line()?, line()?);
                stack.push(Value::Global(match (module, name) {
                    ("torch._utils", "_rebuild_tensor_v2") => Global::RebuildTensor,
                    ("torch", "FloatStorage") => Global::FloatStorage,
                    ("collections", "OrderedDict") => Global::OrderedDict,
                    _ => bail!("the checkpoint uses {module}.{name}, which is not allowed"),
                }));
            }
            b'q' | b'r' => {
                let (key, width) = if op == b'q' {
                    (bytes(data, at, 1)?[0].into(), 1)
                } else {
                    (u32_at(data, at)?, 4)
                };
                at += width;
                memo.insert(key, stack.last().context(underflow)?.clone());
            }
            b'h' | b'j' => {
                let (key, width) = if op == b'h' {
                    (bytes(data, at, 1)?[0].into(), 1)
                } else {
                    (u32_at(data, at)?, 4)
                };
                at += width;
                stack.push(memo.get(&key).context("malformed pickle: unknown memo key")?.clone());
            }
            b't' => {
                let items = pop_to_mark(&mut stack)?;
                stack.push(Value::Tuple(Rc::new(items)));
            }
            0x85..=0x87 => {
                let first = stack.len().checked_sub(usize::from(op - 0x84)).context(underflow)?;
                let items = stack.split_off(first);
                stack.push(Value::Tuple(Rc::new(items)));
            }
            // BINPERSID：('storage', FloatStorage, 键, 设备, 元素个数)
            b'Q' => {
                let Some(Value::Tuple(id)) = stack.pop() else {
                    bail!("malformed storage reference")
                };
                match id.as_slice() {
                    [Value::Text(kind), Value::Global(Global::FloatStorage), Value::Text(key), _, _] if &**kind == "storage" => {
                        stack.push(Value::Storage(key.clone()));
                    }
                    _ => bail!("unsupported storage in the checkpoint"),
                }
            }
            b'R' => {
                let (arguments, function) = (stack.pop().context(underflow)?, stack.pop().context(underflow)?);
                let (Value::Tuple(arguments), Value::Global(function)) = (arguments, function) else {
                    bail!("malformed pickle: bad call")
                };
                stack.push(match (function, arguments.as_slice()) {
                    (Global::OrderedDict, []) => Value::Dict,
                    (Global::RebuildTensor, [Value::Storage(storage), offset, shape, strides, ..]) => {
                        let (shape, strides) = (shape.sizes()?, strides.sizes()?);
                        ensure!(shape.len() == strides.len(), "malformed tensor in the checkpoint");
                        Value::Tensor(Rc::new(RawTensor {
                            storage: storage.clone(),
                            offset: offset.size()?,
                            shape,
                            strides,
                        }))
                    }
                    _ => bail!("malformed pickle: unsupported call"),
                });
            }
            b'u' | b's' => {
                let items = if op == b'u' {
                    pop_to_mark(&mut stack)?
                } else {
                    let first = stack.len().checked_sub(2).context(underflow)?;
                    stack.split_off(first)
                };
                ensure!(matches!(stack.last(), Some(Value::Dict)), "malformed pickle: items without a dict");
                for pair in items.chunks(2) {
                    let [Value::Text(name), Value::Tensor(tensor)] = pair else {
                        bail!("the checkpoint is not a flat dictionary of tensors")
                    };
                    tensors.push((name.to_string(), RawTensor::clone(tensor)));
                }
            }
            b'.' => {
                ensure!(
                    matches!(stack.as_slice(), [Value::Dict]),
                    "the checkpoint is not a state dictionary"
                );
                return Ok(tensors);
            }
            _ => bail!("the checkpoint uses pickle opcode {op:#04x}, which is not allowed"),
        }
    }
}

fn pop_to_mark(stack: &mut Vec<Value>) -> Result<Vec<Value>> {
    let mark = stack
        .iter()
        .rposition(|value| matches!(value, Value::Mark))
        .context("malformed pickle: no mark")?;
    let items = stack.split_off(mark + 1);
    stack.pop();
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// `torch.save({'w': …})` 写出的 pickle：一个 `[2, 3]` 的张量，从存储的第 `offset` 个元素开始。
    fn pickle(global: &str, offset: u8, strides: [u8; 2]) -> Vec<u8> {
        let mut out =
            b"\x80\x02}q\x00(X\x01\x00\x00\x00wq\x01ctorch._utils\n_rebuild_tensor_v2\nq\x02((X\x07\x00\x00\x00storageq\x03".to_vec();
        out.extend(format!("c{global}\n").as_bytes());
        out.extend(b"q\x04X\x01\x00\x00\x000q\x05X\x03\x00\x00\x00cpuq\x06K\x08tq\x07Q");
        out.extend([
            b'K', offset, b'K', 2, b'K', 3, 0x86, b'q', 8, b'K', strides[0], b'K', strides[1], 0x86,
        ]);
        out.extend(b"q\x09\x89ccollections\nOrderedDict\nq\x0a)Rq\x0btq\x0cRq\x0du.");
        out
    }

    /// 最小的未压缩 zip（校验和不看，写 0）。
    fn zip(members: &[(&str, &[u8])], method: u16) -> Vec<u8> {
        let (mut out, mut directory) = (Vec::new(), Vec::new());
        for (name, content) in members {
            let header = out.len() as u32;
            let size = (content.len() as u32).to_le_bytes();
            let mut shared = Vec::new();
            shared.extend([0, 0, 0, 0]);
            shared.extend(method.to_le_bytes());
            shared.extend([0; 8]);
            shared.extend(size);
            shared.extend(size);
            shared.extend((name.len() as u16).to_le_bytes());
            shared.extend([0, 0]);
            out.extend(b"PK\x03\x04");
            out.extend(&shared);
            out.extend(name.as_bytes());
            out.extend(*content);
            directory.extend(b"PK\x01\x02\x00\x00");
            directory.extend(&shared);
            directory.extend([0; 10]);
            directory.extend(header.to_le_bytes());
            directory.extend(name.as_bytes());
        }
        let start = out.len() as u32;
        out.extend(&directory);
        out.extend(b"PK\x05\x06\x00\x00\x00\x00");
        out.extend([(members.len() as u16).to_le_bytes(); 2].concat());
        out.extend((directory.len() as u32).to_le_bytes());
        out.extend(start.to_le_bytes());
        out.extend([0, 0]);
        out
    }

    fn storage() -> Vec<u8> {
        (0..8).flat_map(|value| (value as f32).to_le_bytes()).collect()
    }

    fn open(content: &[u8]) -> Result<TorchCheckpoint> {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        file.write_all(content).unwrap();
        TorchCheckpoint::open(file.path())
    }

    fn error(pickle: &[u8]) -> String {
        let file = zip(&[("a/data.pkl", pickle), ("a/data/0", &storage())], 0);
        format!("{:#}", open(&file).err().expect("should be rejected"))
    }

    #[test]
    fn reads_tensors_at_their_offset() {
        let pickle = pickle("torch\nFloatStorage", 2, [3, 1]);
        let file = zip(&[("a/data.pkl", &pickle), ("a/byteorder", b"little"), ("a/data/0", &storage())], 0);
        let checkpoint = open(&file).unwrap();
        assert_eq!(checkpoint.names().collect::<Vec<_>>(), ["w"]);
        let (shape, bytes) = checkpoint.tensor("w").unwrap();
        assert_eq!(shape, [2, 3]);
        assert_eq!(bytes, &storage()[8..32]);
        assert!(checkpoint.tensor("v").is_none());
    }

    #[test]
    fn rejects_code_and_unsupported_layouts() {
        assert!(error(&pickle("os\nsystem", 0, [3, 1])).contains("os.system, which is not allowed"));
        assert!(error(&pickle("torch\nHalfStorage", 0, [3, 1])).contains("not allowed"));
        assert!(error(&pickle("torch\nFloatStorage", 0, [1, 2])).contains("not contiguous"));
        assert!(error(&pickle("torch\nFloatStorage", 3, [3, 1])).contains("past its storage"));
        // BUILD（会调用 `__setstate__`）。
        assert!(error(b"\x80\x02}b.").contains("opcode 0x62"));
        assert!(error(b"\x80\x02}").contains("truncated"));
        assert!(error(b"\x80\x02R").contains("underflow"));
    }

    #[test]
    fn rejects_files_that_are_not_plain_zip_checkpoints() {
        let pickle = pickle("torch\nFloatStorage", 0, [3, 1]);
        let members: [(&str, &[u8]); 2] = [("a/data.pkl", &pickle), ("a/data/0", &storage())];
        assert!(open(b"").is_err());
        assert!(open(&[7; 64]).is_err());
        assert!(open(&zip(&members, 8)).is_err(), "compressed");
        assert!(open(&zip(&members[..1], 0)).is_err(), "missing storage");
        assert!(open(&zip(&members[1..], 0)).is_err(), "no pickle");
        let big = [members[0], members[1], ("a/byteorder", b"big".as_slice())];
        assert!(open(&zip(&big, 0)).is_err(), "big-endian");
    }
}
