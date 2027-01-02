//! 智能体自译写入时附带的块草稿（`alignDraft`，智能体自译对齐设计 §4.4）：一条 `lines/1` 翻译输出去掉行首序号
//! 之后的部分，块用首尾源词引用标出它译的是哪段源词。
//!
//! 验收与翻译流程接受 `FusionDraft.lines` 的是同一条路（[`run_align_drafts_only`]）：先按目标语格式化译文，
//! 草稿按格式化后的译文重切块正文，再联合定位引用、进块核，块超预算时块内再切一刀。全程不调模型，
//! 也不兜底到配置的文本模型：没落成的句子不给条目，原因（[`DraftIssue`]）交给写草稿的智能体重写一次，
//! 调用方给这些句子句级对应。

use std::collections::{BTreeMap, BTreeSet};

use crate::autocorrect::format_translation_map;
use crate::doc::{AlignMode, TransAlign, TranscriptDoc};
use crate::engines::translate::reading_budget;
use crate::engines::align::{
    AlignOptions, BilingualAnchor, DraftIssue, DraftIssueCode, FusionDraft, FusionDrafts,
    run_align_drafts_only,
};
use crate::filepipe::{TranslateAlignmentInput, TranslateLinesDraft, TranslatePage, TranslateSentence};
use crate::filepipe::lines::{self, Record};
use crate::filepipe::lines_translation;
use crate::sentence::derive_sentences;
use crate::split::TransParams;

/// 一句的译文与它的块草稿。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentDraft {
    pub sentence_id: String,
    /// 智能体写的整句译文（`naturalText`）。
    pub translation: String,
    /// `lines/1` 的一行：`|首..尾|正文|首..尾|正文…`；带行首序号也认。
    pub draft: String,
}

/// 一句的验收结果。
#[derive(Debug, Clone, PartialEq)]
pub struct AgentAlignment {
    pub sentence_id: String,
    /// 按目标语格式化之后的译文（中日文的中西文空格等）：条目的片拼起来就是它，写回时用它替换 `naturalText`。
    pub translation: String,
    /// 落成的块对齐条目；`None` 时调用方给句级对应。
    pub entry: Option<TransAlign>,
    /// 草稿没能落成块对齐的原因。译文一行放得下、根本不需要条目时两者都是 `None`。
    pub issue: Option<DraftIssue>,
}

/// 验收一批块草稿。`doc` 只读它的词与句子；目标语 `lang` 的译文与对齐按草稿重建，不看文稿里已有的。
/// `anchors` 是双语术语锚（源与译文在一句里各只出现一次时必须落在同一片）。
pub fn align_agent_drafts(
    doc: &TranscriptDoc,
    lang: &str,
    drafts: &[AgentDraft],
    anchors: &[BilingualAnchor],
) -> Vec<AgentAlignment> {
    let sentences = derive_sentences(doc, &[]);
    let words_of: BTreeMap<&str, Vec<String>> = sentences
        .iter()
        .map(|sentence| {
            let words = sentence
                .word_indices
                .iter()
                .map(|&index| doc.words[index].text.clone())
                .collect();
            (sentence.id.as_str(), words)
        })
        .collect();

    let mut work = doc.clone();
    let mut table: BTreeMap<String, String> = drafts
        .iter()
        .filter(|draft| words_of.contains_key(draft.sentence_id.as_str()))
        .map(|draft| (draft.sentence_id.clone(), draft.translation.trim().to_owned()))
        .collect();
    format_translation_map(&mut table, lang, None, &[]);

    let mut results: Vec<AgentAlignment> = Vec::with_capacity(drafts.len());
    let mut fusion = FusionDrafts::new();
    for draft in drafts {
        let Some(words) = words_of.get(draft.sentence_id.as_str()) else {
            results.push(rejected(
                draft,
                draft.translation.clone(),
                DraftIssueCode::TextMismatch,
                "sourceSentenceId does not name a sentence of the transcript".to_owned(),
            ));
            continue;
        };
        let translation = table[&draft.sentence_id].clone();
        let record = match parse_draft(&draft.draft) {
            Ok(record) => record,
            Err(message) => {
                results.push(rejected(draft, translation, DraftIssueCode::Syntax, message));
                continue;
            }
        };
        let Some(record) = lines_translation::rebase(&record, &translation) else {
            results.push(rejected(
                draft,
                translation,
                DraftIssueCode::TextMismatch,
                "the chunk texts joined together do not spell this unit's naturalText; keep the translation unchanged and only add chunk markers".to_owned(),
            ));
            continue;
        };
        fusion.insert(
            draft.sentence_id.clone(),
            FusionDraft {
                chunks: Vec::new(),
                rows: false,
                on_groups: false,
                lines: Some(TranslateLinesDraft {
                    record,
                    pieces: Vec::new(),
                    source_words: words.clone(),
                }),
            },
        );
        results.push(AgentAlignment {
            sentence_id: draft.sentence_id.clone(),
            translation,
            entry: None,
            issue: None,
        });
    }

    work.trans.insert(lang.to_owned(), table);
    work.trans_align.remove(lang);
    work.trans_display.remove(lang);
    work.trans_src.remove(lang);
    let options = AlignOptions {
        lang: lang.to_owned(),
        mode: AlignMode::ManyToOne,
        params: Some(TransParams::for_delivery(lang, None)),
        sentences: Some(fusion.keys().cloned().collect::<BTreeSet<_>>()),
        force: true,
        bilingual_anchors: anchors.to_vec(),
        repair_calls: 0,
        accept_short_drafts: true,
        ..AlignOptions::default()
    };
    let outcome = match run_align_drafts_only(&mut work, &options, &fusion) {
        Ok(outcome) => outcome,
        // 只在投影词或 oneToOne 模式下出错，这里都不会发生；真出了错，所有句子按句级处理。
        Err(_) => return results,
    };
    let issues: BTreeMap<&str, &DraftIssue> = outcome
        .draft_issues
        .iter()
        .map(|issue| (issue.sentence_id.as_str(), issue))
        .collect();
    let entries = work.trans_align.get(lang);
    for result in &mut results {
        if result.issue.is_some() {
            continue;
        }
        result.entry = entries.and_then(|table| table.get(&result.sentence_id)).cloned();
        if result.entry.is_none() {
            result.issue = issues.get(result.sentence_id.as_str()).map(|issue| (*issue).clone());
        }
    }
    results
}

fn rejected(
    draft: &AgentDraft,
    translation: String,
    code: DraftIssueCode,
    message: String,
) -> AgentAlignment {
    AgentAlignment {
        sentence_id: draft.sentence_id.clone(),
        translation,
        entry: None,
        issue: Some(DraftIssue {
            sentence_id: draft.sentence_id.clone(),
            code,
            message,
        }),
    }
}

/// 草稿一般不带行首序号（`|…`），补一个再按 `lines/1` 解析；带了也认。改写标记 `~` 不允许：
/// 译文由 `naturalText` 给定，草稿只标块。
fn parse_draft(draft: &str) -> Result<Record, String> {
    let line = draft.trim();
    let numbered = if line.starts_with('|') {
        format!("1 {line}")
    } else {
        line.to_owned()
    };
    let record = lines::parse(&numbered).map_err(|_| {
        "alignDraft is not a valid lines/1 line; write chunks as |first..last|text, escaping | . \\ inside quotes with a backslash".to_owned()
    })?;
    if record.rewrite {
        return Err(
            "the ~ rewrite marker is not allowed in alignDraft; naturalText is the translation, the draft only marks chunks over it"
                .to_owned(),
        );
    }
    Ok(record)
}

/// 智能体读句子时的一句提示（智能体自译对齐设计 §4.3），口径与翻译流程的 `lines/1` 页相同。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentenceHint {
    pub sentence_id: String,
    /// 整句的阅读预算：显示秒数 × 目标语言的 cps，向下取整，单位是阅读单位（显示宽度）。
    pub budget: usize,
    /// 预计要切成几片时，带 `¦` 片标的源句；一条放得下时 `None`。
    pub pieces: Option<String>,
}

/// 每句的阅读预算与片标提示：与翻译流程给 `lines/1` 页算 `data-budget` 和片标同一套函数
/// （[`reading_budget`]、[`lines_translation::pieces_with_dictionary`]、[`lines_translation::with_pieces`]），
/// 行宽按画面上的字幕条（[`TransParams::for_cues`]），所以片数就是预计切出的条数。只是读时的提示，不写进文稿。
///
/// `dictionary` 给出一段文字里词典分词器的词界（与 [`crate::word_breaks::dictionary_word_boundaries`] 同形）：
/// 片标不开在它不认的字间。原生调用方直接传那个函数；编辑器的 WebAssembly 由调用方用 `Intl.Segmenter` 算好传进来。
pub fn agent_sentence_hints(
    doc: &TranscriptDoc,
    lang: &str,
    dictionary: &dyn Fn(&str) -> Vec<usize>,
) -> Vec<SentenceHint> {
    let params = TransParams::for_cues(lang);
    let page = TranslatePage {
        source_lang: doc.lang.clone(),
        target_lang: lang.to_owned(),
        project_fingerprint: String::new(),
        context_before: None,
        context_after: None,
        sections: Vec::new(),
    };
    derive_sentences(doc, &[])
        .iter()
        .map(|sentence| {
            let budget = reading_budget(doc, sentence, lang);
            let words: Vec<String> = sentence
                .word_indices
                .iter()
                .map(|&index| doc.words[index].text.clone())
                .collect();
            let glue = sentence.word_indices.iter().map(|&index| doc.words[index].glue).collect();
            let item = TranslateSentence {
                id: sentence.id.clone(),
                source: sentence.source_text.clone(),
                editable: true,
                budget: Some(budget),
                alignment: Some(TranslateAlignmentInput {
                    source_words: words.clone(),
                    source_glue: glue,
                    needs_split: false,
                    groups: Vec::new(),
                }),
                ..TranslateSentence::default()
            };
            let boundaries =
                lines_translation::pieces_with_dictionary(&page, &item, &params, dictionary);
            let pieces = if boundaries.is_empty() {
                None
            } else {
                lines_translation::with_pieces(&sentence.source_text, &words, &boundaries)
            };
            SentenceHint {
                sentence_id: sentence.id.clone(),
                budget,
                pieces,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::{DocEngine, DocMedia, Speaker, Word};
    use crate::engines::align::{AGENT_LINES_ALIGNER_TAG, AGENT_LINES_SPLIT_ALIGNER_TAG};

    fn w(id: &str, t0: f64, t1: f64, text: &str) -> Word {
        Word {
            id: id.to_owned(),
            t0,
            t1,
            text: text.to_owned(),
            sp: "s1".to_owned(),
            glue: false,
        }
    }

    fn doc(words: Vec<Word>) -> TranscriptDoc {
        let mut doc = TranscriptDoc::new(
            DocMedia {
                id: None,
                path: None,
                hash: "sha256-00".to_owned(),
                duration: 1000.0,
                sample_rate: None,
            },
            "en",
            DocEngine {
                name: "test".to_owned(),
                version: None,
                aligned_words: true,
            },
        );
        doc.speakers.insert(
            "s1".to_owned(),
            Speaker {
                name: "S1".to_owned(),
                hue: None,
            },
        );
        doc.words = words;
        doc
    }

    /// 两句：第一句 8 个词（译文要切），第二句一个词（一行放得下）。
    fn two_sentences() -> TranscriptDoc {
        doc(vec![
            w("g1.0", 0.0, 0.4, "alpha"),
            w("g1.1", 0.4, 0.8, "bravo"),
            w("g1.2", 0.8, 1.2, "charlie"),
            w("g1.3", 1.2, 1.6, "delta"),
            w("g1.4", 1.6, 2.0, "echo,"),
            w("g1.5", 2.0, 2.4, "foxtrot"),
            w("g1.6", 2.4, 2.8, "golf"),
            w("g1.7", 2.8, 3.2, "hotel."),
            w("g2.0", 3.4, 3.8, "Done."),
        ])
    }

    fn draft(sentence_id: &str, translation: &str, draft: &str) -> AgentDraft {
        AgentDraft {
            sentence_id: sentence_id.to_owned(),
            translation: translation.to_owned(),
            draft: draft.to_owned(),
        }
    }

    fn one(doc: &TranscriptDoc, item: AgentDraft) -> AgentAlignment {
        let mut results = align_agent_drafts(doc, "zh", &[item], &[]);
        assert_eq!(results.len(), 1);
        results.remove(0)
    }

    const LONG: &str = "第一段译文需要自然对应，第二段译文负责完整收尾。";

    #[test]
    fn a_located_draft_becomes_an_agent_block_alignment() {
        let result = one(
            &two_sentences(),
            draft(
                "s-g1.0",
                LONG,
                "|alpha..echo,|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。",
            ),
        );
        assert_eq!(result.issue, None);
        let entry = result.entry.expect("block alignment");
        assert_eq!(entry.aligner.as_deref(), Some(AGENT_LINES_ALIGNER_TAG));
        assert_eq!(entry.mode, AlignMode::ManyToOne);
        assert_eq!(entry.words.len(), 8);
        let texts: Vec<&str> = entry.pieces.iter().map(|piece| piece.text.as_str()).collect();
        assert_eq!(texts, ["第一段译文需要自然对应，", "第二段译文负责完整收尾。"]);
        assert_eq!((entry.pieces[0].from, entry.pieces[0].to), (Some(0), Some(4)));
        assert_eq!((entry.pieces[1].from, entry.pieces[1].to), (Some(5), Some(7)));
        assert_eq!(result.translation, LONG);
    }

    #[test]
    fn a_numbered_line_is_read_too() {
        let result = one(
            &two_sentences(),
            draft(
                "s-g1.0",
                LONG,
                "7 |alpha..echo,|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。",
            ),
        );
        assert!(result.entry.is_some(), "{:?}", result.issue);
    }

    #[test]
    fn an_over_budget_block_is_split_in_place() {
        let long = "第二段译文负责完整收尾这一块写得太长超过了二十个字。";
        let translation = format!("第一段译文需要自然对应，{long}");
        let result = one(
            &two_sentences(),
            draft(
                "s-g1.0",
                &translation,
                &format!("|alpha..echo,|第一段译文需要自然对应，|foxtrot..hotel.|{long}"),
            ),
        );
        let entry = result.entry.expect("split in place");
        assert_eq!(entry.aligner.as_deref(), Some(AGENT_LINES_SPLIT_ALIGNER_TAG));
        assert_eq!(entry.pieces.len(), 3);
        assert_eq!(
            entry.pieces.iter().map(|piece| piece.text.as_str()).collect::<String>(),
            translation
        );
    }

    #[test]
    fn the_translation_is_formatted_and_the_draft_follows_it() {
        let translation = "我们用GPU加速了第一段，第二段译文负责完整收尾。";
        let result = one(
            &two_sentences(),
            draft(
                "s-g1.0",
                translation,
                "|alpha..echo,|我们用GPU加速了第一段，|foxtrot..hotel.|第二段译文负责完整收尾。",
            ),
        );
        assert_eq!(result.translation, "我们用 GPU 加速了第一段，第二段译文负责完整收尾。");
        let entry = result.entry.expect("block alignment");
        assert_eq!(
            entry.pieces.iter().map(|piece| piece.text.as_str()).collect::<String>(),
            result.translation
        );
    }

    #[test]
    fn a_sentence_that_fits_one_line_needs_no_entry_and_no_issue() {
        let result = one(&two_sentences(), draft("s-g2.0", "完成。", "|Done.|完成。"));
        assert_eq!(result.entry, None);
        assert_eq!(result.issue, None);
    }

    /// 短句标了两块时照收，画面上断成两条才有各自的时间；草稿用不上时和没标一样，不报原因。
    #[test]
    fn a_short_sentence_keeps_its_blocks_and_never_reports_an_issue() {
        let doc = two_sentences();
        let result = one(&doc, draft("s-g1.0", "先做前半，再做后半。", "|alpha..echo,|先做前半，|foxtrot..hotel.|再做后半。"));
        let entry = result.entry.expect("block alignment");
        assert_eq!(entry.blocks.iter().map(|block| block.src).collect::<Vec<_>>(), [(0, 4), (5, 7)]);
        assert_eq!(result.issue, None);

        // 切在词中间的块缝用不上。
        let result = one(&doc, draft("s-g1.0", "先做前半部分。", "|alpha..echo,|先做前半部|foxtrot..hotel.|分。"));
        assert!(result.entry.is_none_or(|entry| entry.blocks.len() > 1));
        assert_eq!(result.issue, None);
    }

    fn issue(result: AgentAlignment) -> DraftIssue {
        assert_eq!(result.entry, None);
        result.issue.expect("issue")
    }

    #[test]
    fn broken_syntax_and_rewrites_are_syntax_issues() {
        let doc = two_sentences();
        let broken = issue(one(&doc, draft("s-g1.0", LONG, "|alpha..echo,|第一段译文需要自然对应，|foxtrot")));
        assert_eq!(broken.code, DraftIssueCode::Syntax);
        assert!(broken.message.contains("lines/1"), "{}", broken.message);
        let rewrite = issue(one(
            &doc,
            draft("s-g1.0", LONG, "1~ |alpha..echo,|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。"),
        ));
        assert_eq!(rewrite.code, DraftIssueCode::Syntax);
        assert!(rewrite.message.contains("~"), "{}", rewrite.message);
    }

    #[test]
    fn chunk_text_that_differs_from_the_translation_is_a_text_mismatch() {
        let result = issue(one(
            &two_sentences(),
            draft("s-g1.0", LONG, "|alpha..echo,|第一段译文需要对应，|foxtrot..hotel.|第二段译文负责收尾。"),
        ));
        assert_eq!(result.code, DraftIssueCode::TextMismatch);
        assert_eq!(result.sentence_id, "s-g1.0");
    }

    #[test]
    fn an_unknown_sentence_is_a_text_mismatch() {
        let result = issue(one(&two_sentences(), draft("s-nope", LONG, "|alpha..echo,|x")));
        assert_eq!(result.code, DraftIssueCode::TextMismatch);
    }

    #[test]
    fn a_quote_missing_from_the_sentence_is_named() {
        let result = issue(one(
            &two_sentences(),
            draft("s-g1.0", LONG, "|alpha..zulu|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。"),
        ));
        assert_eq!(result.code, DraftIssueCode::AnchorUnresolved);
        assert!(result.message.contains("chunk 1 quote |alpha..zulu|"), "{}", result.message);
    }

    #[test]
    fn an_unknown_chunk_is_named() {
        let result = issue(one(
            &two_sentences(),
            draft("s-g1.0", LONG, "|?|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。"),
        ));
        assert_eq!(result.code, DraftIssueCode::AnchorUnresolved);
        assert!(result.message.contains("chunk 1 is marked |?|"), "{}", result.message);
    }

    #[test]
    fn a_block_too_long_even_after_one_split_is_over_budget() {
        let first = "第一段";
        let second = "第二段译文负责完整收尾这一块写得实在太长太长了，超过了两倍的阅读预算还要再多出好几个字才行。";
        let translation = format!("{first}{second}");
        let result = issue(one(
            &two_sentences(),
            draft("s-g1.0", &translation, &format!("|alpha..alpha|{first}|bravo..hotel.|{second}")),
        ));
        assert_eq!(result.code, DraftIssueCode::OverBudget, "{}", result.message);
    }

    #[test]
    fn each_draft_gets_its_own_result_in_input_order() {
        let doc = two_sentences();
        let results = align_agent_drafts(
            &doc,
            "zh",
            &[
                draft("s-g2.0", "完成。", "|Done.|完成。"),
                draft(
                    "s-g1.0",
                    LONG,
                    "|alpha..echo,|第一段译文需要自然对应，|foxtrot..hotel.|第二段译文负责完整收尾。",
                ),
            ],
            &[],
        );
        assert_eq!(
            results.iter().map(|result| result.sentence_id.as_str()).collect::<Vec<_>>(),
            ["s-g2.0", "s-g1.0"]
        );
        assert!(results[0].entry.is_none() && results[1].entry.is_some());
    }

    /// 长句给出片标与预算，一行放得下的短句只有预算。
    #[test]
    fn hints_mark_pieces_only_where_a_split_is_expected() {
        let text = "So the thing I keep coming back to is that the model you train today will be obsolete \
                    before the paper about it even gets published, and that changes everything.";
        let mut words: Vec<Word> = text
            .split(' ')
            .filter(|word| !word.is_empty())
            .enumerate()
            .map(|(i, word)| w(&format!("g1.{i}"), i as f64 * 0.4, i as f64 * 0.4 + 0.35, word))
            .collect();
        let end = words.last().unwrap().t1;
        words.push(w("g2.0", end + 0.5, end + 0.9, "Done."));
        let hints = agent_sentence_hints(
            &doc(words),
            "zh",
            &crate::word_breaks::dictionary_word_boundaries,
        );
        assert_eq!(hints.len(), 2);
        assert_eq!(hints[0].sentence_id, "s-g1.0");
        assert_eq!(hints[0].budget, (end * 9.0).floor() as usize);
        let pieces = hints[0].pieces.as_deref().expect("the long sentence is split");
        assert!(pieces.contains(" \u{a6} "), "{pieces}");
        assert_eq!(pieces.replace(" \u{a6} ", " "), text.split_whitespace().collect::<Vec<_>>().join(" "));
        assert_eq!(hints[1], SentenceHint { sentence_id: "s-g2.0".to_owned(), budget: 3, pieces: None });
    }

    /// 预计的条数按画面上切条的行宽（21 个全角字），不按翻译流程的 16 个。英译中按原文字符数的 0.34 估：
    /// 61 个字符约 21 个字，一条放得下；62 个约 22 个字，两条。
    #[test]
    fn hints_expect_rows_as_wide_as_the_cues() {
        let pieces = |last: &str| {
            let words = ["alpha"; 11]
                .into_iter()
                .chain([last])
                .enumerate()
                .map(|(i, word)| w(&format!("g1.{i}"), i as f64 * 0.6, i as f64 * 0.6 + 0.5, word))
                .collect();
            agent_sentence_hints(&doc(words), "zh", &crate::word_breaks::dictionary_word_boundaries)[0]
                .pieces
                .clone()
        };
        assert_eq!(pieces("hotel."), None);
        let marked = pieces("hotels.").expect("one character more needs two cues");
        assert_eq!(marked.matches('\u{a6}').count(), 1, "{marked}");
    }

    /// 中文一字一词：片标开在词典认的词界上。编辑器经 `Intl.Segmenter`（ICU4C）给的片只在叠词处不同
    /// （「再看看 ¦ 它们」，见 editor-wasm 的 Node 测试）：两边的 `cjdict` 同源，分词实现不同。
    #[test]
    fn chinese_hints_cut_at_dictionary_word_boundaries() {
        let text = "今天这期视频我会分享最终筛选出来的一些工具，然后我们再看看它们在真实项目里到底表现怎么样，最后给大家一个推荐。";
        let words: Vec<Word> = text
            .chars()
            .enumerate()
            .map(|(i, ch)| w(&format!("g1.{i}"), i as f64 * 0.25, i as f64 * 0.25 + 0.2, &ch.to_string()))
            .collect();
        let mut source = doc(words);
        source.lang = "zh".to_owned();
        let hints = agent_sentence_hints(&source, "en", &crate::word_breaks::dictionary_word_boundaries);
        assert_eq!(
            hints[0].pieces.as_deref(),
            Some("今天这期视频我会分享 ¦ 最终筛选出来的一些工具， ¦ 然后我们再看 ¦ 看它们在真实项目里 ¦ 到底表现怎么样， ¦ 最后给大家一个推荐。")
        );
    }
}
