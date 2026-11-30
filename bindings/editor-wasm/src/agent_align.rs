//! 智能体自译写入时附带的块草稿（`alignDraft`，智能体自译对齐设计 §4.4）：Runtime 写入译文前把带草稿的单元交给这里，
//! 由字幕与翻译核心的 [`align_agent_drafts`] 验收（与翻译流程接受 `lines/1` 草稿同一条路，不调模型），
//! 落成的块对齐写成 v3 的 `alignment`；没落成的给出原因，Runtime 给这些单元句级对应并写进回执。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use speech_doc::engines::agent_align::{AgentDraft, agent_sentence_hints, align_agent_drafts};
use speech_doc::engines::align::{BilingualAnchor, DraftIssueCode};
use speech_doc::sentence::derive_sentences;
use speech_doc_bridge::{V3Documents, to_transcript_doc, unit_alignment};
use video_model::speech::SpeechBody;
use video_model::translation::UnitAlignment;

use crate::speakers::media_for;
use crate::{EntryError, invalid_input};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    /// 译文的源转写（`baocut.speech/1` 正文）。
    speech: SpeechBody,
    /// 转写的语言（文档记录的 `language`）；没有时按未定处理，只影响源侧的锚点与分词口径。
    #[serde(default)]
    source_language: Option<String>,
    /// 译文的目标语言（BCP 47）。
    target_language: String,
    units: Vec<UnitInput>,
    /// 双语术语锚：源与译文在一句里各只出现一次时必须落在同一片。
    #[serde(default)]
    anchors: Vec<BilingualAnchor>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UnitInput {
    unit_id: String,
    source_sentence_id: String,
    natural_text: String,
    align_draft: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Output {
    /// 与输入的 `units` 一一对应。
    units: Vec<UnitOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UnitOutput {
    unit_id: String,
    /// 按目标语格式化之后的译文（中日文的中西文空格等）；块对齐的 `textHash` 与片都按它算，写回时替换 `naturalText`。
    natural_text: String,
    /// 落成的块对齐；null 时调用方给句级对应。
    alignment: Option<UnitAlignment>,
    /// 没落成块对齐的原因。译文一行放得下、根本不用切时 `alignment` 与它都没有。
    #[serde(skip_serializing_if = "Option::is_none")]
    issue: Option<IssueOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IssueOutput {
    code: DraftIssueCode,
    message: String,
}

/// 验收一批块草稿（JSON）。正文读不懂是 `INVALID_SPEECH`；草稿本身的问题不是调用失败，逐单元写在 `issue` 里。
pub fn agent_align(input: &[u8]) -> Result<String, EntryError> {
    let input: Input = serde_json::from_slice(input).map_err(invalid_input)?;
    let media = media_for(&input.speech);
    let doc = to_transcript_doc(&V3Documents {
        media: &media,
        language: input.source_language.as_deref(),
        speech: &input.speech,
        translations: &[],
    })
    .map_err(|error| EntryError {
        code: "INVALID_SPEECH",
        message: error.message,
    })?;
    let drafts: Vec<AgentDraft> = input
        .units
        .iter()
        .map(|unit| AgentDraft {
            sentence_id: unit.source_sentence_id.clone(),
            translation: unit.natural_text.clone(),
            draft: unit.align_draft.clone(),
        })
        .collect();
    let results = align_agent_drafts(&doc, &input.target_language, &drafts, &input.anchors);
    let sentence_words: HashMap<String, Vec<String>> = derive_sentences(&doc, &[])
        .into_iter()
        .map(|sentence| {
            let ids = sentence.word_indices.iter().map(|&i| doc.words[i].id.clone()).collect();
            (sentence.id, ids)
        })
        .collect();
    let mut units = Vec::with_capacity(results.len());
    for (unit, result) in input.units.iter().zip(results) {
        let words = sentence_words.get(&result.sentence_id).cloned().unwrap_or_default();
        let alignment = match &result.entry {
            Some(entry) => Some(unit_alignment(entry, &result.translation, words).map_err(|error| EntryError {
                code: "INTERNAL",
                message: error.message,
            })?),
            None => None,
        };
        units.push(UnitOutput {
            unit_id: unit.unit_id.clone(),
            natural_text: result.translation,
            alignment,
            issue: result.issue.map(|issue| IssueOutput {
                code: issue.code,
                message: issue.message,
            }),
        });
    }
    Ok(serde_json::to_string(&Output { units }).expect("output always serializes"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HintsInput {
    speech: SpeechBody,
    #[serde(default)]
    source_language: Option<String>,
    target_language: String,
    /// 句子源文 → 词典分词器在它里面的词界（UTF-8 字节偏移，不含首尾）：调用方用 `Intl.Segmenter` 算好传进来，
    /// 这里不带 ICU4X 的词表。缺了的文字当作没有可信的字间词界（片标只开在空格、标点与换文字处）。
    #[serde(default)]
    dictionary_breaks: HashMap<String, Vec<usize>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HintsOutput {
    sentences: Vec<HintOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HintOutput {
    sentence_id: String,
    /// 整句的阅读预算（显示宽度）。
    budget: usize,
    /// 预计要切成几片时带 `¦` 片标的源句；一条放得下时没有。
    #[serde(skip_serializing_if = "Option::is_none")]
    pieces: Option<String>,
}

/// 智能体读句子时的提示（智能体自译对齐设计 §4.3）：每句的阅读预算，要切的句子另给带片标的源句。正文读不懂是 `INVALID_SPEECH`。
pub fn agent_hints(input: &[u8]) -> Result<String, EntryError> {
    let input: HintsInput = serde_json::from_slice(input).map_err(invalid_input)?;
    let media = media_for(&input.speech);
    let doc = to_transcript_doc(&V3Documents {
        media: &media,
        language: input.source_language.as_deref(),
        speech: &input.speech,
        translations: &[],
    })
    .map_err(|error| EntryError {
        code: "INVALID_SPEECH",
        message: error.message,
    })?;
    let breaks = &input.dictionary_breaks;
    let dictionary = |text: &str| breaks.get(text).cloned().unwrap_or_default();
    let sentences = agent_sentence_hints(&doc, &input.target_language, &dictionary)
        .into_iter()
        .map(|hint| HintOutput {
            sentence_id: hint.sentence_id,
            budget: hint.budget,
            pieces: hint.pieces,
        })
        .collect();
    Ok(serde_json::to_string(&HintsOutput { sentences }).expect("output always serializes"))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{agent_align, agent_hints};

    fn speech() -> Value {
        let words = [
            ("w0", 0, 400_000, "alpha"),
            ("w1", 400_000, 800_000, "bravo"),
            ("w2", 800_000, 1_200_000, "charlie"),
            ("w3", 1_200_000, 1_600_000, "delta"),
            ("w4", 1_600_000, 2_000_000, "echo,"),
            ("w5", 2_000_000, 2_400_000, "foxtrot"),
            ("w6", 2_400_000, 2_800_000, "golf"),
            ("w7", 2_800_000, 3_200_000, "hotel."),
            ("w8", 3_400_000, 3_800_000, "Done."),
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

    fn run(units: Value) -> Value {
        let input = json!({ "speech": speech(), "sourceLanguage": "en", "targetLanguage": "zh-Hans", "units": units });
        let output = agent_align(&serde_json::to_vec(&input).unwrap()).expect("entry succeeds");
        serde_json::from_str(&output).unwrap()
    }

    #[test]
    fn located_drafts_become_v3_block_alignments() {
        let output = run(json!([{
            "unitId": "t-s-w0",
            "sourceSentenceId": "s-w0",
            "naturalText": "我们用GPU加速了第一段，第二段译文负责完整收尾。",
            "alignDraft": "|alpha..echo,|我们用GPU加速了第一段，|foxtrot..hotel.|第二段译文负责完整收尾。"
        }]));
        let unit = &output["units"][0];
        assert_eq!(unit["unitId"], "t-s-w0");
        assert_eq!(unit["naturalText"], "我们用 GPU 加速了第一段，第二段译文负责完整收尾。");
        assert!(unit.get("issue").is_none(), "{unit}");
        let alignment = &unit["alignment"];
        assert_eq!(alignment["basis"], "natural");
        assert_eq!(alignment["correspondence"], "block");
        assert_eq!(alignment["sourceWordIds"], json!(["w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7"]));
        assert_eq!(alignment["split"]["aligner"], "agent-lines+anchor/1");
        assert_eq!(alignment["split"]["mode"], "many-to-one");
        assert_eq!(alignment["split"]["wordAnchored"], true);
        assert_eq!(alignment["blocks"][0]["sourceWordRange"], json!({ "firstWordId": "w0", "lastWordId": "w4" }));
        assert_eq!(alignment["split"]["pieces"][1]["text"], "第二段译文负责完整收尾。");
        assert!(alignment["textHash"].as_str().unwrap().starts_with("sha256:"));
    }

    #[test]
    fn rejected_drafts_carry_an_issue_and_no_alignment() {
        let output = run(json!([
            {
                "unitId": "a",
                "sourceSentenceId": "s-w0",
                "naturalText": "第一段译文需要自然对应，第二段译文负责完整收尾。",
                "alignDraft": "|alpha..zulu|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。"
            },
            {
                "unitId": "b",
                "sourceSentenceId": "s-w8",
                "naturalText": "完成。",
                "alignDraft": "|Done.|完成。"
            }
        ]));
        let rejected = &output["units"][0];
        assert_eq!(rejected["alignment"], Value::Null);
        assert_eq!(rejected["issue"]["code"], "anchor-unresolved");
        assert!(rejected["issue"]["message"].as_str().unwrap().contains("|alpha..zulu|"));
        let short = &output["units"][1];
        assert_eq!(short["alignment"], Value::Null);
        assert!(short.get("issue").is_none(), "{short}");
    }

    #[test]
    fn an_unreadable_speech_is_an_entry_error() {
        let input = json!({ "speech": { "schema": "nope" }, "targetLanguage": "zh", "units": [] });
        let error = agent_align(&serde_json::to_vec(&input).unwrap()).unwrap_err();
        assert!(matches!(error.code, "INVALID_INPUT" | "INVALID_SPEECH"), "{error:?}");
    }

    /// 每句一条提示；一行放得下的短句没有 `pieces`。
    #[test]
    fn hints_give_every_sentence_a_budget() {
        let output: Value = serde_json::from_str(
            &agent_hints(&serde_json::to_vec(&json!({ "speech": speech(), "sourceLanguage": "en", "targetLanguage": "zh-Hans" })).unwrap())
                .unwrap(),
        )
        .unwrap();
        let sentences = output["sentences"].as_array().unwrap();
        assert_eq!(sentences.len(), 2);
        assert_eq!(sentences[1], json!({ "sentenceId": "s-w8", "budget": 3 }));
        assert!(sentences[0]["budget"].as_u64().unwrap() >= 28);
    }
}
