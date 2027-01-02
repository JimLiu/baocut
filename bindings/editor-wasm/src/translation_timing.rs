//! 按块取时间的译文切条（智能体自译对齐设计 §4.6）：译文单元有效的块对齐时，给出每一片对应源词的时间，
//! 编辑器的「放到画面上」与 Runtime 的 `captions_create` 照旧按标点与显示宽度断行，只把每条的起止换成按块映射出的时间。
//! 判有效与取时间都由字幕与翻译核心的 [`block_piece_timings`] 完成，和 Speech Worker 给翻译流程切条同一口径。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use speech_doc::sentence::derive_sentences;
use speech_doc::split::block_piece_timings;
use speech_doc_bridge::{V3Documents, to_transcript_doc};
use video_model::speech::SpeechBody;
use video_model::translation::TranslationBody;

use crate::speakers::media_for;
use crate::{EntryError, invalid_input};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    /// 译文的源转写（`baocut.speech/1` 正文）。
    speech: SpeechBody,
    /// 转写的语言（文档记录的 `language`）。
    #[serde(default)]
    source_language: Option<String>,
    /// 译文正文（`baocut.translation/2`）。
    translation: TranslationBody,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Output {
    /// 有块时间的单元；不在里面的单元按整句处理。
    units: Vec<UnitTiming>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UnitTiming {
    unit_id: String,
    /// 按顺序的片；`chars` 是片文字去掉空白后的字数，`start`、`end` 是素材时钟上的秒。
    pieces: Vec<PieceOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PieceOutput {
    chars: usize,
    start: f64,
    end: f64,
}

/// 一份译文里有块对齐的单元的片时间（JSON）。正文读不懂是 `INVALID_SPEECH`。
pub fn translation_timing(input: &[u8]) -> Result<String, EntryError> {
    let input: Input = serde_json::from_slice(input).map_err(invalid_input)?;
    let media = media_for(&input.speech);
    let lang = input.translation.language.clone();
    let doc = to_transcript_doc(&V3Documents {
        media: &media,
        language: input.source_language.as_deref(),
        speech: &input.speech,
        translations: std::slice::from_ref(&input.translation),
    })
    .map_err(|error| EntryError {
        code: "INVALID_SPEECH",
        message: error.message,
    })?;
    let sentences: HashMap<String, _> = derive_sentences(&doc, &[])
        .into_iter()
        .map(|sentence| (sentence.id.clone(), sentence))
        .collect();
    let units = input
        .translation
        .units
        .iter()
        .filter_map(|unit| {
            let sentence = sentences.get(&unit.source_sentence_id)?;
            let pieces = block_piece_timings(&doc, sentence, &lang)?;
            Some(UnitTiming {
                unit_id: unit.id.clone(),
                pieces: pieces
                    .into_iter()
                    .map(|piece| PieceOutput {
                        chars: piece.chars,
                        start: piece.start,
                        end: piece.end,
                    })
                    .collect(),
            })
        })
        .collect();
    Ok(serde_json::to_string(&Output { units }).expect("output always serializes"))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::translation_timing;
    use crate::agent_align::agent_align;

    fn speech() -> Value {
        let words = [
            ("w0", 0, 400_000, "alpha"),
            ("w1", 400_000, 800_000, "bravo"),
            ("w2", 800_000, 1_200_000, "charlie"),
            ("w3", 1_200_000, 1_600_000, "delta"),
            ("w4", 1_600_000, 2_000_000, "echo,"),
            ("w5", 2_500_000, 2_900_000, "foxtrot"),
            ("w6", 2_900_000, 3_300_000, "golf"),
            ("w7", 3_300_000, 3_700_000, "hotel."),
            ("w8", 3_900_000, 4_300_000, "Done."),
        ];
        json!({
            "schema": "baocut.speech/1",
            "timescale": 1_000_000,
            "words": words.iter().map(|(id, start, end, text)| json!({
                "id": id, "text": text, "start": start, "end": end, "speaker": "spk-1"
            })).collect::<Vec<_>>(),
            "speakers": [{ "id": "spk-1", "name": "S1" }],
        })
    }

    /// 智能体的块草稿落成的对齐，按片给出时间：片对应那段源词的首词起点与末词终点。
    #[test]
    fn block_aligned_units_get_piece_timings() {
        let accepted: Value = serde_json::from_str(
            &agent_align(
                &serde_json::to_vec(&json!({
                    "speech": speech(), "sourceLanguage": "en", "targetLanguage": "zh-Hans",
                    "units": [{
                        "unitId": "t-s-w0", "sourceSentenceId": "s-w0",
                        "naturalText": "我们用GPU加速了第一段，第二段译文负责完整收尾。",
                        "alignDraft": "|alpha..echo,|我们用GPU加速了第一段，|foxtrot..hotel.|第二段译文负责完整收尾。"
                    }]
                }))
                .unwrap(),
            )
            .unwrap(),
        )
        .unwrap();
        let unit = &accepted["units"][0];
        let translation = json!({
            "schema": "baocut.translation/2",
            "language": "zh-Hans",
            "sourceBasis": { "speechRef": { "id": "speech", "revision": "1" }, "sequenceId": "seq", "scopeLineage": [], "editViewHash": "" },
            "units": [
                {
                    "id": "t-s-w0", "sourceSentenceId": "s-w0", "sourceFingerprint": "",
                    "naturalText": unit["naturalText"], "alignment": unit["alignment"], "status": "draft"
                },
                {
                    "id": "t-s-w8", "sourceSentenceId": "s-w8", "sourceFingerprint": "",
                    "naturalText": "完成。",
                    "alignment": { "basis": "natural", "correspondence": "sentence", "blocks": [], "sourceWordIds": ["w8"], "textHash": "sha256:0" },
                    "status": "draft"
                }
            ]
        });
        let output: Value = serde_json::from_str(
            &translation_timing(&serde_json::to_vec(&json!({ "speech": speech(), "sourceLanguage": "en", "translation": translation })).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            output,
            json!({ "units": [{ "unitId": "t-s-w0", "pieces": [
                { "chars": 13, "start": 0.0, "end": 2.0 },
                { "chars": 12, "start": 2.5, "end": 3.7 },
            ]}]})
        );
    }

    /// 短句标了两块：两块并在一片里（一行放得下），时间仍按两块给。
    #[test]
    fn blocks_merged_into_one_piece_keep_their_own_timings() {
        let accepted: Value = serde_json::from_str(
            &agent_align(
                &serde_json::to_vec(&json!({
                    "speech": speech(), "sourceLanguage": "en", "targetLanguage": "zh-Hans",
                    "units": [{
                        "unitId": "t-s-w0", "sourceSentenceId": "s-w0",
                        "naturalText": "先做前半，再做后半。",
                        "alignDraft": "|alpha..echo,|先做前半，|foxtrot..hotel.|再做后半。"
                    }]
                }))
                .unwrap(),
            )
            .unwrap(),
        )
        .unwrap();
        let unit = &accepted["units"][0];
        assert_eq!(unit["alignment"]["split"]["pieces"].as_array().unwrap().len(), 1, "{unit}");
        let translation = json!({
            "schema": "baocut.translation/2",
            "language": "zh-Hans",
            "sourceBasis": { "speechRef": { "id": "speech", "revision": "1" }, "sequenceId": "seq", "scopeLineage": [], "editViewHash": "" },
            "units": [{
                "id": "t-s-w0", "sourceSentenceId": "s-w0", "sourceFingerprint": "",
                "naturalText": unit["naturalText"], "alignment": unit["alignment"], "status": "draft"
            }]
        });
        let output: Value = serde_json::from_str(
            &translation_timing(&serde_json::to_vec(&json!({ "speech": speech(), "sourceLanguage": "en", "translation": translation })).unwrap())
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            output,
            json!({ "units": [{ "unitId": "t-s-w0", "pieces": [
                { "chars": 5, "start": 0.0, "end": 2.0 },
                { "chars": 5, "start": 2.5, "end": 3.7 },
            ]}]})
        );
    }

    #[test]
    fn an_unreadable_translation_is_an_entry_error() {
        let input = json!({ "speech": speech(), "translation": { "schema": "nope" } });
        let error = translation_timing(&serde_json::to_vec(&input).unwrap()).unwrap_err();
        assert_eq!(error.code, "INVALID_INPUT");
    }
}
