//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/tokenizer.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas 的 SentencePiece 反分词，照上游 `haas-gguf` 的 `tokenizer.cpp` 移植（即 NeMo 的做法）：`▁` 是空格，连续的
//! 字节片（`<0xNN>`）拼成 UTF-8（无效字节换成 U+FFFD），未知片读作 ` ⁇ `，控制片消失；然后去掉紧挨在词表标点
//! （`haas.tokenizer.no_space_before`）前面的空白，再去掉首尾空白。

use anyhow::{Result, ensure};

use super::gguf::GgufFile;

/// gguf 的分词片类型（llama.cpp 的约定）。
const UNKNOWN: i64 = 2;
const CONTROL: i64 = 3;
const BYTE: i64 = 6;

const WORD_START: &str = "\u{2581}";
const UNKNOWN_SURFACE: &str = " \u{2047} ";

enum Piece {
    Text(String),
    Byte(u8),
    Unknown,
    Control,
}

pub struct Detokenizer {
    pieces: Vec<Piece>,
    no_space_before: Vec<char>,
}

impl Detokenizer {
    pub fn load(file: &GgufFile, vocab_size: usize) -> Result<Self> {
        let texts = file.strs("tokenizer.ggml.tokens")?;
        let types = file.ints("tokenizer.ggml.token_type")?;
        ensure!(texts.len() == vocab_size, "vocabulary size disagrees with haas.vocab_size");
        ensure!(
            types.len() == texts.len(),
            "tokenizer.ggml.token_type has {} entries for {} tokens",
            types.len(),
            texts.len()
        );
        let pieces = texts
            .into_iter()
            .zip(types)
            .enumerate()
            .map(|(index, (text, kind))| {
                Ok(match kind {
                    BYTE => Piece::Byte(
                        byte_piece(&text).ok_or_else(|| anyhow::anyhow!("token {index} is a byte piece but is not written <0xNN>"))?,
                    ),
                    UNKNOWN => Piece::Unknown,
                    CONTROL => Piece::Control,
                    _ => Piece::Text(text.replace(WORD_START, " ")),
                })
            })
            .collect::<Result<_>>()?;
        let no_space_before = file
            .optional_str("haas.tokenizer.no_space_before")?
            .unwrap_or_default()
            .chars()
            .collect();
        Ok(Self { pieces, no_space_before })
    }

    /// 标签序列 → 文本。越界的编号（不该出现：解码只在词表里取）按控制片处理。
    pub fn decode(&self, ids: impl IntoIterator<Item = usize>) -> String {
        let mut text = String::new();
        let mut bytes = Vec::new();
        for id in ids {
            match self.pieces.get(id) {
                Some(Piece::Byte(byte)) => {
                    bytes.push(*byte);
                    continue;
                }
                Some(Piece::Text(piece)) => {
                    push_bytes(&mut text, &bytes);
                    text.push_str(piece);
                }
                Some(Piece::Unknown) => {
                    push_bytes(&mut text, &bytes);
                    text.push_str(UNKNOWN_SURFACE);
                }
                Some(Piece::Control) | None => push_bytes(&mut text, &bytes),
            }
            bytes.clear();
        }
        push_bytes(&mut text, &bytes);
        self.tidy(&text)
    }

    /// 去掉标点前的空白与首尾空白。
    fn tidy(&self, text: &str) -> String {
        let chars: Vec<char> = text.chars().collect();
        let kept: Vec<char> = chars
            .iter()
            .enumerate()
            .filter(|&(i, &c)| !(is_space(c) && chars.get(i + 1).is_some_and(|next| self.no_space_before.contains(next))))
            .map(|(_, &c)| c)
            .collect();
        let start = kept.iter().position(|&c| !is_space(c)).unwrap_or(kept.len());
        let end = kept.iter().rposition(|&c| !is_space(c)).map_or(start, |index| index + 1);
        kept[start..end].iter().collect()
    }
}

/// `<0xNN>` → 字节。
fn byte_piece(piece: &str) -> Option<u8> {
    let hex = piece.strip_prefix("<0x")?.strip_suffix('>')?;
    let digits = hex.len() == 2 && hex.bytes().all(|b| b.is_ascii_hexdigit());
    digits.then(|| u8::from_str_radix(hex, 16).ok()).flatten()
}

/// 字节按 UTF-8 接到文本后面：每个开不了有效序列的字节换成一个 U+FFFD（与上游逐字节替换一致）。
fn push_bytes(text: &mut String, mut bytes: &[u8]) {
    while !bytes.is_empty() {
        match std::str::from_utf8(bytes) {
            Ok(valid) => {
                text.push_str(valid);
                return;
            }
            Err(error) => {
                let (valid, rest) = bytes.split_at(error.valid_up_to());
                text.push_str(std::str::from_utf8(valid).expect("checked prefix"));
                let invalid = error.error_len().unwrap_or(rest.len());
                text.extend(std::iter::repeat_n('\u{fffd}', invalid));
                bytes = &rest[invalid..];
            }
        }
    }
}

/// Python 的 `str.isspace()`（转写里会出现的字符）。
fn is_space(c: char) -> bool {
    matches!(
        c,
        ' ' | '\t'
            | '\n'
            | '\u{b}'
            | '\u{c}'
            | '\r'
            | '\u{1c}'..='\u{1f}'
            | '\u{85}'
            | '\u{a0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200a}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202f}'
            | '\u{205f}'
            | '\u{3000}'
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detokenizer() -> Detokenizer {
        Detokenizer {
            pieces: vec![
                Piece::Control,                    // 0
                Piece::Unknown,                    // 1
                Piece::Text(" こんにちは".into()), // 2
                Piece::Text(" 、".into()),         // 3
                Piece::Byte(0xe3),                 // 4
                Piece::Byte(0x81),                 // 5
                Piece::Byte(0x82),                 // 6
                Piece::Text("世界".into()),        // 7
                Piece::Text(" 。".into()),         // 8
            ],
            no_space_before: "、。".chars().collect(),
        }
    }

    #[test]
    fn joins_pieces_and_drops_space_before_punctuation() {
        let detokenizer = detokenizer();
        assert_eq!(detokenizer.decode([0, 2, 3, 7, 8]), "こんにちは、世界。");
        // 字节片拼成「あ」（E3 81 82）。
        assert_eq!(detokenizer.decode([4, 5, 6, 7]), "あ世界");
        // 截断的字节序列逐字节换成 U+FFFD；未知片读作 ⁇。
        assert_eq!(detokenizer.decode([4, 5, 7]), "\u{fffd}\u{fffd}世界");
        assert_eq!(detokenizer.decode([1, 7]), "\u{2047} 世界");
        assert_eq!(detokenizer.decode([]), "");
    }

    #[test]
    fn reads_byte_pieces() {
        assert_eq!(byte_piece("<0x0A>"), Some(0x0a));
        assert_eq!(byte_piece("<0xe3>"), Some(0xe3));
        assert_eq!(byte_piece("<0x1>"), None);
        assert_eq!(byte_piece("<0x+1>"), None);
        assert_eq!(byte_piece("0x41"), None);
    }
}
