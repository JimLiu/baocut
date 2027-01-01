# 第三方声明

BaoCut 的原创材料采用 [BaoCut Community License 1.0](LICENSE)。下列第三方代码与资源保留各自原始许可；本项目许可不改变这些组件已经授予的权利。

BaoCut 的部分代码与资源移植、改写或复制自下列开源项目。代码文件开头的注释写明了来源文件与改动；复制的资源文件列在各节里。

## 文件预览

- PDF.js（Mozilla，`pdfjs-dist`，Apache-2.0）：PDF Worker、渲染器、CMap、标准字体与图片解码器；字体、CMap 和解码器保留各自的许可。
- file-type（MIT）及其依赖：文件内容前缀识别，不依赖文件扩展名。
- DOMPurify（Cure53，Apache-2.0 OR MPL-2.0）：静态 HTML 预览的内容清理。

构建从安装包原文收集这些声明，随 Electron 与 Web 输出到 `assets/file-preview-licenses.txt`（`tools/pdf-licenses.ts`）。

## Open Artifacts

- 来源：Open Artifacts（https://github.com/openartifactsai/open-artifacts，`@openartifactsai/cli`、`@openartifactsai/harness-kit`、`@openartifactsai/protocol`）
- Copyright 2026 openartifactsai
- 许可：Apache License, Version 2.0（全文见下文「Paseo」一节）

作品（幻灯片、文档、设计稿等，[作品设计](docs/design/artifacts/artifacts-design.md)）由 Open Artifacts 提供。桌面安装包在 `resources/open-artifact/` 附带 `@openartifactsai/cli` 的运行时（`scripts/`、`vendor/`，用它自己的 `runtime pack` 只取 BaoCut 提供的作品类型，代码没有修改）及其 `LICENSE` 与 `NOTICE`，那份运行时里打进的第三方组件的声明随它分发；Runtime 与界面打进了 `@openartifactsai/harness-kit` 与 `@openartifactsai/protocol`，没有修改。

## Paseo

- 来源：Paseo（https://github.com/getpaseo/paseo）
- Copyright (c) 2025-present Mohamed Boudra
- 许可：Apache License, Version 2.0（全文见下）

移植或改写了其中部分机制的 BaoCut 文件（相对原作有修改，修改内容见各文件开头的注释）：

- `packages/agent-drivers/src/cli-command.ts`
- `packages/agent-drivers/src/jsonl-lines.ts`
- `packages/agent-drivers/src/stream-end.ts`
- `packages/agent-drivers/src/windows-command.test.ts`
- `packages/agent-drivers/src/windows-command.ts`
- `packages/agent-drivers/src/acp/acp-connection.ts`
- `packages/agent-drivers/src/acp/acp-driver.ts`
- `packages/agent-drivers/src/acp/acp-elicitation.ts`
- `packages/agent-drivers/src/acp/acp-items.ts`
- `packages/agent-drivers/src/acp/acp-presets.ts`
- `packages/agent-drivers/src/acp/acp-session.ts`
- `packages/agent-drivers/src/claude/claude-background.ts`
- `packages/agent-drivers/src/claude/claude-binary.ts`
- `packages/agent-drivers/src/claude/claude-driver.ts`
- `packages/agent-drivers/src/claude/claude-import.ts`
- `packages/agent-drivers/src/claude/claude-items.ts`
- `packages/agent-drivers/src/claude/claude-models.ts`
- `packages/agent-drivers/src/claude/claude-query.ts`
- `packages/agent-drivers/src/claude/claude-session.ts`
- `packages/agent-drivers/src/claude/claude-todo.ts`
- `packages/agent-drivers/src/codex/codex-background.ts`
- `packages/agent-drivers/src/codex/codex-import.ts`
- `packages/agent-drivers/src/codex/codex-models.ts`
- `packages/agent-drivers/src/codex/codex-session.ts`
- `packages/agent-drivers/src/codex/map-item.ts`
- `packages/agent-drivers/src/opencode/opencode-binary.ts`
- `packages/agent-drivers/src/opencode/opencode-driver.ts`
- `packages/agent-drivers/src/opencode/opencode-items.ts`
- `packages/agent-drivers/src/opencode/opencode-models.ts`
- `packages/agent-drivers/src/opencode/opencode-preset.ts`
- `packages/agent-drivers/src/opencode/opencode-server.ts`
- `packages/agent-drivers/src/opencode/opencode-session.ts`
- `packages/agent-drivers/src/pi/pi-driver.ts`
- `packages/agent-drivers/src/pi/pi-items.ts`
- `packages/agent-drivers/src/pi/pi-models.ts`
- `packages/agent-drivers/src/pi/pi-rpc-process.ts`
- `packages/agent-drivers/src/pi/pi-session.ts`
- `packages/harness/src/background-work.ts`
- `packages/ui/src/model/composer-completions.ts`
- `packages/ui/src/model/composer-recall.test.ts`
- `packages/ui/src/model/composer-recall.ts`
- `packages/ui/src/model/message-queue.ts`
- `packages/ui/src/runtime/message-queue-runner.ts`
- `designs/baocut/app/model-composer-recall.js`

另有一些单点的行为修正按 Paseo 的对应提交改写，在代码处以 `paseo <commit>` 标明。

### Apache License, Version 2.0

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

## speech-swift

- 来源：[speech-swift](https://github.com/soniqo/speech-swift)（soniqo；原始版权声明为 `Copyright 2025 Ivan Digital`）
- 许可：Apache License, Version 2.0；[上游 LICENSE 的原文副本](crates/model-runtime/licenses/speech-swift.txt)保留完整条款、版权与免责声明。

BaoCut 的 Qwen3-ASR、Whisper、强制对齐、Silero VAD，以及 HTDemucs 人声分离的部分实现参考或改写自该项目（部分先移植到 BaoCut v2，再移入当前项目）。相关 Swift 实现已改写为 Rust，并适配 BaoCut 的 MLX / candle 张量后端、按清单读取的模型包、错误与任务接口；推理与前后处理另按模型官方实现校正。每个相关实现文件开头保留版权、来源文件与修改声明，原有模型上游的来源说明同时保留。ASR 文件注明参考关系：算法以 Rust 实现，MLX 与 candle 后端有本项目自己的适配；Whisper 仍保留其 BaoCut 早先 Swift 实现的来源说明。

下列文件包含参考或改写部分；表格区分两种关系，不表示整份文件均来自 speech-swift，也不包含仅使用相同模型或框架的代码。模型权重、词典和音色录音的许可独立于本项目的代码许可，仍按各自来源声明。

| BaoCut 文件（相对仓库根） | speech-swift 来源文件（相对上游根） | 使用方式 |
| --- | --- | --- |
| `crates/model-runtime/src/backend/candle/aligner.rs` | `Sources/Qwen3ASR/ForcedAligner.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/candle/audio_encoder.rs` | `Sources/Qwen3ASR/AudioEncoder.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/candle/layers.rs` | `Sources/Qwen3ASR/QuantizedTextDecoder.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/candle/qwen3.rs` | `Sources/Qwen3ASR/Qwen3ASR.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/candle/silero.rs` | `Sources/SpeechVAD/SileroModel.swift / Sources/SpeechVAD/SileroVAD.swift / Sources/SpeechVAD/SileroWeightLoading.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/candle/text_decoder.rs` | `Sources/Qwen3ASR/QuantizedTextDecoder.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/candle/weights.rs` | `Sources/Qwen3ASR/WeightLoading.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/coreml/whisper.rs` | `Sources/WhisperASR/WhisperCoreMLRuntime.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/aligner.rs` | `Sources/Qwen3ASR/ForcedAligner.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/qwen3/audio_encoder.rs` | `Sources/Qwen3ASR/AudioEncoder.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/qwen3/layers.rs` | `Sources/Qwen3ASR/QuantizedTextDecoder.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/qwen3/model.rs` | `Sources/Qwen3ASR/Qwen3ASR.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/qwen3/text_decoder.rs` | `Sources/Qwen3ASR/QuantizedTextDecoder.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/qwen3/weights.rs` | `Sources/Qwen3ASR/WeightLoading.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/backend/mlx/silero.rs` | `Sources/SpeechVAD/SileroModel.swift / Sources/SpeechVAD/SileroVAD.swift / Sources/SpeechVAD/SileroWeightLoading.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/separate/config.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucsConfig.swift` | 移植改写 |
| `crates/model-runtime/src/separate/htdemucs/layers.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucsLayers.swift` | 移植改写 |
| `crates/model-runtime/src/separate/htdemucs/model.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucs.swift` | 移植改写 |
| `crates/model-runtime/src/separate/htdemucs/separator.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucsSeparator.swift` | 移植改写 |
| `crates/model-runtime/src/separate/htdemucs/transformer.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucsTransformer.swift` | 移植改写 |
| `crates/model-runtime/src/separate/segment.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucsSeparator.swift` | 移植改写 |
| `crates/model-runtime/src/separate/stft.rs` | `Sources/SourceSeparation/HTDemucs/HTDemucsSpec.swift` | 移植改写 |
| `crates/model-runtime/src/speech/align_common.rs` | `Sources/Qwen3ASR/ForcedAligner.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/decoding.rs` | `Sources/Qwen3ASR/Qwen3ASR.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/mel.rs` | `Sources/Qwen3ASR/AudioPreprocessing.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/qwen3_asr.rs` | `Sources/Qwen3ASR/Configuration.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/text_prep.rs` | `Sources/Qwen3ASR/TextPreprocessing.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/timestamp.rs` | `Sources/Qwen3ASR/TimestampCorrection.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/tokenizer.rs` | `Sources/AudioCommon/Tokenizer.swift` | 参考实现，Rust 重写 |
| `crates/model-runtime/src/speech/whisper_decoding.rs` | `Sources/WhisperASR/WhisperGenerationConfig.swift / Sources/WhisperASR/WhisperByteLevelTokenizer.swift` | 参考实现，Rust 重写 |

人声分离模块的 `mod.rs` 另汇总来源与修改范围。上游许可副本与来源路径按 speech-swift `1f54e56cf137078ed681a03e0955e777f7314610` 核对；该版本号用于定位声明来源，不表示当前实现与该版本完全相同。

本声明和上游许可副本随桌面与 Web 构建分发；桌面安装包在 `resources/THIRD_PARTY_NOTICES.md` 与 `resources/crates/model-runtime/licenses/speech-swift.txt` 保留可直接读取的副本。

## Haas-ASR

- 来源：[Haas-ASR](https://github.com/third-intelligence/Haas-ASR)（third-intelligence；上游许可文件未附具体的版权声明行）
- 许可：Apache License, Version 2.0；[Haas-ASR 上游 LICENSE 的原文副本](crates/model-runtime/licenses/haas-asr.txt)保留完整条款与免责声明。

BaoCut 的日语识别模型族 `haas`（Haas-ja）移植自该项目的 GGUF 推理实现 `ondevice/gguf`（C++ / ggml）：算法改写为 Rust，编码器分别适配 BaoCut 的 MLX 与 candle 后端（Q8_0 矩阵在 MLX 上换成逐值相同的 8 位仿射量化），mel 前端、预测网络与 TDT 解码在主机上计算，并接入按清单读取的模型包、VAD 流水线、对齐器与转写接口。每个相关文件开头保留来源文件与修改声明。没有移植上游的流式识别、自定义词表加权（boosting）与 FiLM 条件。模型权重（`third-intelligence/Haas-ja-v1.5-GGUF`，Apache-2.0）的许可独立于本项目的代码许可，由模型包登记的许可说明。

| BaoCut 文件（相对仓库根） | Haas-ASR 来源文件（相对上游根） | 使用方式 |
| --- | --- | --- |
| `crates/model-runtime/src/backend/candle/haas.rs` | `ondevice/gguf/src/encoder.cpp` | 移植改写 |
| `crates/model-runtime/src/backend/mlx/haas.rs` | `ondevice/gguf/src/encoder.cpp` | 移植改写 |
| `crates/model-runtime/src/speech/haas/config.rs` | `ondevice/gguf/src/model.cpp` | 移植改写 |
| `crates/model-runtime/src/speech/haas/decoder.rs` | `ondevice/gguf/src/decoder.cpp` | 移植改写 |
| `crates/model-runtime/src/speech/haas/frontend.rs` | `ondevice/gguf/src/mel.cpp` | 移植改写 |
| `crates/model-runtime/src/speech/haas/mod.rs` | `ondevice/gguf/src/model.cpp / ondevice/gguf/src/encoder.cpp` | 移植改写 |
| `crates/model-runtime/src/speech/haas/text.rs` | `ondevice/gguf/src/tokenizer.cpp` | 移植改写 |

上游许可副本与来源路径按 Haas-ASR `b4c7a4febb51c91ca8ec9d11e1851ae61022866c` 核对；该版本号用于定位声明来源，不表示当前实现与该版本完全相同。桌面安装包在 `resources/crates/model-runtime/licenses/haas-asr.txt` 保留可直接读取的许可副本。

## GroovaMusic

- 来源：[GroovaMusic](https://github.com/inclusionAI/GroovaMusic)（inclusionAI）
- 版权：Copyright (c) 2026 Ant Group. All rights reserved.
- 许可：GroovaMusic Academic Research License，**仅限非商业的学术研究，禁止商用与生产使用**；[上游 LICENSE.txt 的原文副本](crates/model-runtime/licenses/groovamusic.txt)保留完整条款、第三方组件清单与它们的许可。

BaoCut 的本地音乐生成模型族 `groova-music` 移植自该项目的推理代码（Python / PyTorch），并做了修改：以 Rust 与 MLX 重写，注意力、流匹配与抗混叠滤波改写成适合 MLX 的等价形式，长音频分窗解码，接入按清单读取的模型包、取消与进度。每个相关文件开头保留来源与修改声明。这些文件是上游许可所说的改写件，继续受 GroovaMusic Academic Research License 约束，不在 BaoCut 自己的代码许可之内；不需要它们时可以整个删去 `crates/model-runtime/src/music/groova/`。没有移植上游的训练代码与 CUDA 图优化。

| BaoCut 文件（相对仓库根） | GroovaMusic 来源文件（相对上游根） | 使用方式 |
| --- | --- | --- |
| `crates/model-runtime/src/music/groova/mod.rs` | `groova/model/groova.py` | 移植改写 |
| `crates/model-runtime/src/music/groova/engine.rs` | `groova/model/{groova,encoder,quantizer}.py` | 移植改写 |
| `crates/model-runtime/src/music/groova/transformer.rs` | `groova/model/{transformer,qwen,encoder}.py` | 移植改写 |
| `crates/model-runtime/src/music/groova/flow.rs` | `groova/model/{flow_head,flow_matching}.py` | 移植改写 |
| `crates/model-runtime/src/music/groova/decoder.rs` | `groova/codec/{decoder,bigvgan,resample,activations}.py` | 移植改写 |

上游代码改写自下列项目，相应部分按各自的许可：[BigVGAN](https://github.com/NVIDIA/BigVGAN)（Copyright (c) 2024 NVIDIA CORPORATION，MIT）、[HiFi-GAN](https://github.com/jik876/hifi-gan)（MIT）、[snake](https://github.com/EdwardDixon/snake)（MIT）、[alias-free-torch](https://github.com/junjun3518/alias-free-torch)（Apache-2.0）、[julius](https://github.com/adefossez/julius)（MIT）、[VoxCPM](https://github.com/OpenBMB/VoxCPM)（Apache-2.0）、[Qwen2](https://github.com/QwenLM/Qwen2) 与 [Transformers](https://github.com/huggingface/transformers)（Apache-2.0）。MIT 与 Apache-2.0 的全文见上面副本的附录 A、B。

模型权重（`inclusionAI/GroovaMusic`）适用同名许可，不随应用分发：用户确认许可后从上游仓库下载，BaoCut 不转存、不另外发布转换过的权重。

上游许可副本与来源路径按 GroovaMusic `93e17df9332a83ea4ce8ccafe55381a8af42f783` 核对。桌面安装包在 `resources/crates/model-runtime/licenses/groovamusic.txt` 保留可直接读取的许可副本。

## Stem Fission

- 来源：[Stem Fission](https://github.com/facebookresearch/stem-fission)（Meta）；模型权重 [`facebook/stem-fission`](https://huggingface.co/facebook/stem-fission)
- 版权：Copyright (c) Meta Platforms, Inc. and affiliates.；音频编码器源自 PupuM2D，Copyright (c) 2026 PupuM2D contributors
- 许可：MIT License；[Stem Fission 与 PupuM2D 的许可原文](crates/model-runtime/licenses/stem-fission.txt)

BaoCut 的本地音轨分离模型族 `stem-fission` 移植自该项目的推理代码（Python / PyTorch），并做了修改：以 Rust 与 MLX 重写，半精度推理，频谱注意力分批算，接入按清单读取的模型包、取消与进度；只要人声与背景时不算用不到的声部。每个相关文件开头保留来源与修改声明。没有移植去混响模型与命令行工具。

| BaoCut 文件（相对仓库根） | Stem Fission 来源文件（相对上游根） | 使用方式 |
| --- | --- | --- |
| `crates/model-runtime/src/separate/stem_fission/mod.rs` | `stem_fission/{models,pipeline}.py` | 移植改写 |
| `crates/model-runtime/src/separate/stem_fission/engine.rs` | `stem_fission/pipeline.py` | 移植改写 |
| `crates/model-runtime/src/separate/stem_fission/encoder.rs` | `stem_fission/{encoder,rotary}.py` | 移植改写 |
| `crates/model-runtime/src/separate/stem_fission/network.rs` | `stem_fission/{separator,rotary}.py` | 移植改写 |
| `crates/model-runtime/src/separate/stem_fission/resample.rs` | `stem_fission/{encoder,pipeline}.py` | 移植改写 |
| `crates/model-runtime/src/separate/stem_fission/weights.rs` | `stem_fission/{encoder,separator}.py` | 移植改写 |

模型权重同为 MIT License，不随应用分发：安装模型时从上游仓库下载，BaoCut 不转存、不另外发布转换过的权重。

上游许可副本与来源路径按 stem-fission `5f4ab8b5a12427bba01634497e80f1692f2d6693` 核对。桌面安装包在 `resources/crates/model-runtime/licenses/stem-fission.txt` 保留可直接读取的许可副本。

## audio.cpp

- 来源：[audio.cpp](https://github.com/0xShug0/audio.cpp)，版本 0.9.10-preview（标签 `v0.9.10-preview`）
- 版权：Copyright 2026 ShugoAI LLC
- 许可：Apache License, Version 2.0；[audio.cpp 与第三方组件的许可原文](packages/models/licenses/audio.cpp.txt)收录上游 `LICENSE` 与下列组件的完整许可条款。

BaoCut 的本地语音合成、本地音乐生成、添加的人声分离模型与 Cohere Transcribe 2、SenseVoice Small、TinyASR 的本地转写都由 audio.cpp 引擎执行。应用原样分发上游发布页的可执行文件 `audiocpp_cli` 与 `audiocpp_server`（Apple Silicon 的 macOS 为 Metal 构建，Intel Mac 为 CPU 构建；Windows 标准版为 CPU 构建，CUDA 版与 Vulkan 版为 Vulkan 构建），放在 `resources/bin/audiocpp/`，旁边附上游 `LICENSE`；BaoCut 没有修改其源码，源码见上游仓库对应标签。BaoCut 以子进程调用它（命令行与本机 HTTP 接口），不链接它的代码。上游构建静态链接了下列第三方组件，许可原文均收在上面的副本里：

| 组件（上游路径） | 许可 |
| --- | --- |
| ggml（`external/ggml`，The ggml authors） | MIT |
| llama.cpp 的分词代码（`external/llama_tokenizer`，The ggml authors） | MIT |
| cJSON（`external/cJSON`，Dave Gamble and cJSON contributors） | MIT |
| cpp-httplib（`external/cpp-httplib`，yhirose） | MIT |
| libyaml（`external/libyaml`，Ingy döt Net、Kirill Simonov） | MIT |
| utf8proc（`external/utf8proc`，Julia-language developers、Public Software Group 与 Unicode, Inc.） | MIT；Unicode 数据许可 |
| LZ4（`external/lz4`，Yann Collet） | BSD 2-Clause |
| SentencePiece（`external/sentencepiece`，Google） | Apache-2.0 |
| SentencePiece 内含的 Abseil、Darts-clone、esaxx、Protocol Buffers lite | Apache-2.0、BSD 3-Clause、MIT、BSD 3-Clause |

Windows 的引擎包旁附 Microsoft Visual C++ 运行库（`msvcp140*.dll`、`vcruntime140*.dll`、`vcomp140.dll`），按 Microsoft Visual C++ Redistributable 的条款随附。`audiocpp_server` 内置的网页界面 BaoCut 不启用（`--no-ui`）。

模型权重不属于 audio.cpp，也不随应用分发：用户按需下载的 GGUF 按各模型原始发布的许可，设置页在下载前列出许可名称、链接与摘要，不可商用的要先确认。Built with Fish Audio. Fish Audio S2 Pro 的可选下载权重采用 [Fish Audio Research License](https://huggingface.co/fishaudio/s2-pro/blob/main/LICENSE.md)。This model is licensed under the Fish Audio Research License, Copyright © 39 AI, INC. All Rights Reserved.

桌面安装包在 `resources/packages/models/licenses/audio.cpp.txt` 保留这份许可原文的可直接读取的副本。

## LiteRT-LM（Windows 版 C 库）

- 来源：[LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM)，版本 0.18.0（标签 `v0.18.0`，提交 `b2f686e`）
- 版权：Copyright The ODML Authors（Google LLC）
- 许可：Apache License, Version 2.0；[LiteRT-LM 与第三方组件的许可原文](packages/models/licenses/litert-lm.txt)收录上游 `LICENSE` 与下列组件的完整许可条款。

本机语义检索的 EmbeddingGemma 2 模型包经 LiteRT-LM 的 C API 编码。上游没有发布 Windows 的 C 库：BaoCut 从上游未修改的 v0.18.0 源码按上游的 Bazel 配置构建 `litert-lm.dll`（来源与重建步骤见 [`packages/models/vendor/litertlm-runtime/README.md`](packages/models/vendor/litertlm-runtime/README.md)），Windows 安装包把它放在 `resources/bin/litertlm-runtime/`，旁边附上游 `LICENSE`。Model Worker 在运行期打开它，不在构建时链接。macOS 的 C 库不随应用分发，由用户安装模型包时从上游发布页下载。这份 DLL 静态链接了下列第三方组件，许可原文均收在上面的副本里：

| 组件 | 许可 |
| --- | --- |
| TensorFlow Lite / LiteRT、XLA、TSL、Abseil、SentencePiece、FlatBuffers、ruy、gemmlowp、tokenizers-cpp | Apache-2.0 |
| XNNPACK、Protocol Buffers、RE2、kissfft | BSD 3-Clause |
| cpuinfo、pthreadpool | BSD 2-Clause |
| FP16、FXdiv、farmhash、nlohmann/json | MIT |
| Eigen | MPL-2.0（个别文件另有许可，原文一并收录） |
| NEON_2_SSE（Intel） | Intel 的 BSD 式许可 |
| Ooura FFT（fft2d） | Ooura 的许可：可为任何目的使用、复制、修改 |
| stb、miniaudio | MIT 或公有领域，二选一 |
| zlib、minizip | zlib |
| llguidance、Hugging Face tokenizers、Oniguruma（onig）与它们依赖的约 80 个 Rust crate，及 Rust 标准库 | MIT、Apache-2.0、BSD 2-Clause 等（各 crate 的原文见副本） |

DLL 依赖 Windows 系统组件与 Microsoft Visual C++ v14 运行库，后者不随包，与 BaoCut 的 Windows 版对运行库的要求相同。模型权重不随应用分发，用户按需下载，许可（Apache-2.0）在下载前列出。

桌面安装包在 `resources/packages/models/licenses/litert-lm.txt` 保留这份许可原文的可直接读取的副本。

## lobe-icons

- 来源：lobe-icons（https://github.com/lobehub/lobe-icons）
- Copyright (c) 2023 LobeHub
- 许可：MIT License（全文见下）

原样复制的服务商图标（未修改内容，只按服务商 id 改了文件名；每个文件里的 `<title>` 与 `style="flex:none;line-height:1"` 是它的原样标记）：

- `designs/baocut/assets/vendors/anthropic.svg`
- `designs/baocut/assets/vendors/codex.svg`（原名 `codex-color.svg`）
- `designs/baocut/assets/vendors/cursor.svg`
- `designs/baocut/assets/vendors/deepseek.svg`（原名 `deepseek-color.svg`）
- `designs/baocut/assets/vendors/elevenlabs.svg`
- `designs/baocut/assets/vendors/githubcopilot.svg`
- `designs/baocut/assets/vendors/google.svg`（原名 `gemini-color.svg`）
- `designs/baocut/assets/vendors/groq.svg`
- `designs/baocut/assets/vendors/minimax.svg`（原名 `minimax-color.svg`）
- `designs/baocut/assets/vendors/mistral.svg`（原名 `mistral-color.svg`）
- `designs/baocut/assets/vendors/moonshot.svg`（原名 `kimi.svg`）
- `designs/baocut/assets/vendors/openai.svg`
- `designs/baocut/assets/vendors/opencode.svg`
- `designs/baocut/assets/vendors/openrouter.svg`
- `designs/baocut/assets/vendors/pi.svg`
- `designs/baocut/assets/vendors/qwen.svg`（原名 `qwen-color.svg`）
- `designs/baocut/assets/vendors/siliconflow.svg`（原名 `siliconcloud-color.svg`）
- `designs/baocut/assets/vendors/volcengine.svg`（原名 `volcengine-color.svg`）
- `designs/baocut/assets/vendors/xai.svg`
- `designs/baocut/assets/vendors/zhipu.svg`（原名 `zhipu-color.svg`）

`packages/ui/src/components/vendor-icons/` 下是上面其中 9 个文件的逐字节副本（应用里 Agent 选择器的图标；`designs/baocut/app/icon-sync.test.js` 核对两份一致）：

- `packages/ui/src/components/vendor-icons/anthropic.svg`
- `packages/ui/src/components/vendor-icons/codex.svg`
- `packages/ui/src/components/vendor-icons/cursor.svg`
- `packages/ui/src/components/vendor-icons/githubcopilot.svg`
- `packages/ui/src/components/vendor-icons/google.svg`
- `packages/ui/src/components/vendor-icons/moonshot.svg`
- `packages/ui/src/components/vendor-icons/opencode.svg`
- `packages/ui/src/components/vendor-icons/pi.svg`
- `packages/ui/src/components/vendor-icons/xai.svg`

这些图标中的名称与标志是各自所有者的商标，只用于标明 BaoCut 连接的是哪家服务，不表示所有者认可或赞助 BaoCut。

### MIT License

```text
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Spectrum 2 图标

- 来源：Adobe React Spectrum（https://github.com/adobe/react-spectrum），`@react-spectrum/s2` 的 workflow 图标
- 许可：Apache License, Version 2.0（全文见上文「Paseo」一节）

外壳图标 `designs/baocut/assets/shell/*.svg`（`packages/ui/src/components/shell-icons/` 是逐字节相同的一份）里：`summary.svg` 是 S2 `ListBulleted` 的路径，未改；`sidebar.svg`、`sidebar-hidden.svg`、`tabs.svg`、`hide-tabs.svg` 用 S2 展开面板图标（expand right）的方框与面板条，`sidebar.svg` 把面板条加宽到 4，`hide-tabs.svg` 加一条中线；`full.svg`、`exit-full.svg`、`tabs-plus.svg` 是 BaoCut 按 S2 画法自绘。逐个来源见原型同目录的 `provenance.json`。

这组外壳图标的选型（侧栏开关、标签页、完整视图、会话摘要）与完整视图两角的比例（臂长、跨度、两角间距）参考了 OpenAI Codex 桌面应用 26.930.61225 的外壳图标；图形按 S2 画法重画，没有复制它的路径数据。OpenAI 与 Codex 是其所有者的商标，参考不表示所有者认可或赞助 BaoCut。

## HyperFrames

- 来源：HyperFrames（https://github.com/hyperframes/hyperframes）
- 许可：Apache License, Version 2.0（全文见上文「Paseo」一节）

BaoCut 实现了 HyperFrames 公开的作者合同（合同标识 `hyperframes/1`）：根元素的 `data-*` 属性（`data-composition-id`、`data-width`、`data-height`、`data-fps`、`data-duration`）与 `window.__timelines[id].seek`，用来验证、取帧和烘焙按这个合同写的代码包（[代码包规范 §4.7](docs/spec/code-bundle-spec.md#47-hyperframes)）。BaoCut 没有移植、改写或复制 HyperFrames 的代码或资源，也不随应用分发它；本节只说明这个合同的出处。

## 随包贴纸

元素面板的贴纸包（`stickers/`，原型里是逐字节相同的 `designs/baocut/assets/stickers/`）随 Runtime 与安装包分发。每个文件的来源地址、哈希与改动记在 `stickers/provenance.json` 与 `stickers/anim/provenance.json`，许可原文在 `stickers/LICENSES/`，随资源一起分发。

- Microsoft Fluent Emoji（Copyright (c) Microsoft Corporation，MIT，`LICENSES/fluent.txt`）
- Tabler Icons（Copyright (c) 2020-2026 Paweł Kuna，MIT，`LICENSES/tabler.txt`）
- Doodle Icons（Copyright (c) Khushmeen Sidhu，MIT，`LICENSES/doodle.txt`）
- Open Peeps（Pablo Stanley，CC0 1.0，`LICENSES/open-peeps.txt`）
- 动态贴纸 `anim/dyn-*.json`：Google Noto Animated Emoji（CC BY 4.0，`LICENSES/noto-animated-emoji.txt`）；每份文件的 `meta` 里保留署名。
- 32 个 `cta-*.svg` 按钮是 BaoCut 原创（MIT，`LICENSES/baocut.txt`），字形从 SIL Open Font License 1.1 字体转成轮廓，字体与版权见 `LICENSES/fonts-OFL.txt` 与 `LICENSES/fonts-NOTICE.md`。

每个 SVG 文件里也嵌着它适用的声明。

## smol-toml

历史版本配置的 TOML 解析使用 smol-toml（Squirrel Chat，BSD-3-Clause）。随 Runtime 构建分发，原始许可如下：

```text
Copyright (c) Squirrel Chat et al., All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## keyring

Windows Credential Manager 的读写使用 keyring（keyring Developers），本分发选择 MIT 许可：

```text
Copyright (c) 2016 keyring Developers

Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

## mesh-avatar-studio

虚拟主播的运行时与制作工具来自 [mesh-avatar-studio](https://github.com/shinshin86/mesh-avatar-studio)（提交 `3619620`，Yuki Shindo，MIT）：

- `crates/mesh-avatar-core`、`crates/mesh-avatar-wgpu`：拷贝自上游 `native/crates/`，改动见 `crates/mesh-avatar-core/README.md`。
- `crates/mesh-avatar-build`：分层、sprite 与变体请求的算法按上游 `tools/build-layers.py`、`tools/build-sprites.py`、`tools/variant-requests.py` 移植成 Rust，`pack` 命令按上游 `tools/pack-avatar.mjs` 移植，差别见该目录的 `README.md`。
- `crates/puppet/src/mesh_avatar.rs`：视频里画 mesh-avatar 角色的逐像素着色按上游 `mesh-avatar-wgpu/src/avatar.wgsl` 移植到 CPU。

上游 `samples/` 里的示例角色不许单独再分发，没有拷进来；测试夹具是自己生成的角色。原始许可如下：

```text
MIT License

Copyright (c) 2026 Yuki Shindo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## YuNet 人脸检测模型

`packages/models/assets/face-detection/yunet-2023mar.onnx` 是 OpenCV Zoo 的 YuNet 模型（`face_detection_yunet_2023mar.onnx`，内容未改动，只改了文件名），随应用分发，`videos_frames` 用它标出每帧的人脸框。来源（固定到提交）、SHA-256 与许可原文见同目录的 `COPYING.txt`。

- 来源：https://github.com/opencv/opencv_zoo/tree/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet
- 许可：MIT License，Copyright (c) 2020 Shiqi Yu

## Silero VAD 语音活动检测模型

`packages/models/assets/silero-vad/silero-vad-16k.safetensors` 是 Silero VAD 的 16 kHz 权重，取自 audio.cpp 仓库里换好格式的 `silero_vad_16k.safetensors`（内容未改动，只改了文件名），随应用分发，SenseVoice Small 的本地转写用它找出有人说话的区间。来源（固定到提交）、SHA-256 与许可原文见同目录的 `COPYING.txt`。

- 来源：https://github.com/0xShug0/audio.cpp/tree/0e4a6bba947490b0637ea70296db5a4ac474db5a/assets/framework/models/silero_vad ；原模型 https://github.com/snakers4/silero-vad
- 许可：MIT License，Copyright (c) 2020-present Silero Team

## 素材处理与分轨用到的开源项目

下面几项都不把代码编进 BaoCut，只在用到时由用户同意下载（架构设计 §12.9 的受管外部工具），或由用户自己的 ffmpeg 提供；这里列出来源与许可。

- **RIFE**（`rife-ncnn-vulkan`）：视频插帧。可执行文件与模型来自 https://github.com/nihui/rife-ncnn-vulkan （MIT，Copyright (c) 2020 nihui），算法与原始模型来自 https://github.com/hzwer/ECCV2022-RIFE （MIT），用 ncnn（BSD-3-Clause）构建。
- **Real-ESRGAN**（`realesrgan-ncnn-vulkan`）：图片与视频超分。来自 https://github.com/xinntao/Real-ESRGAN （BSD-3-Clause）。
- **抠像权重**：都从 rembg 的发布页下载（https://github.com/danielgatis/rembg ，MIT）。`crates/matte` 的前处理与输出的取法参考 rembg，代码是 BaoCut 自己写的。
  - `matte-models`（默认）：`u2netp.onnx`，U²-Net，https://github.com/xuebinqin/U-2-Net ，Apache-2.0。
  - `matte-models-isnet`（要用时才下载）：`isnet-general-use.onnx`，IS-Net，https://github.com/xuebinqin/DIS 。上游写明代码是 Apache-2.0，没有单独写权重的许可；权重用 DIS5K 数据集训练，它的使用条款只许可非商业的研究与教育，并禁止未经许可的商业使用。这个包下载前的说明里写明这一点。
- **eSpeak NG**（1.52.0）：audio.cpp 引擎运行部分语音合成模型时用它把文字转成音素。来自 https://github.com/espeak-ng/espeak-ng （GPL-3.0-or-later）。BaoCut 不链接它，也不放进安装包；下载用到它的模型时另行下载 BaoCut 构建的动态库与发音数据，压缩包里带许可原文，对应的源码与构建脚本放在同一个发布页（https://github.com/JimLiu/baocut/releases/tag/espeak-ng-v1.52.0 ，做法见 `packages/models/vendor/espeak-ng/README.md`）。
- **vid.stab**：视频去抖。https://github.com/georgmartius/vid.stab （GPL-2.0-or-later）。BaoCut 不分发也不链接它：用户的 ffmpeg 编进了 libvidstab 时，BaoCut 只作为另一个进程调用 ffmpeg 的滤镜。

下面几项只参考了算法，没有拷贝代码：

- **PySceneDetect**（https://github.com/Breakthrough/PySceneDetect ，BSD-3-Clause）：`videos_shots` 的 `adaptive`、`fade` 判据（`shot-detectors.ts`）按它的 AdaptiveDetector 与 ThresholdDetector 的做法。
- **Auto-Editor**（https://github.com/WyattBlue/auto-editor ，Unlicense）：`assets_dead_air`（`dead-air.ts`）的判断顺序按它的做法。
- **color-matcher**（https://github.com/hahnec/color-matcher ，GPL-3.0）：只借鉴了它提供哪几种方法这件事，没有读也没有引用它的代码。`color-transfer.ts` 按公开论文实现：Reinhard et al. 2001（"Color Transfer between Images"）、Pitié & Kokaram 2007（"The linear Monge-Kantorovitch linear colour mapping for example-based colour transfer"）。

## tract

画面推理进程 `vision-worker`（人脸检测 `crates/face-detect` 与抠像 `crates/matte`）用 tract（Sonos，`tract-onnx` 及其依赖的 `tract-*` crate）做纯 Rust 的 ONNX 推理，编进随应用分发的原生程序。tract 以 MIT OR Apache-2.0 双许可发布，本分发选择 MIT 许可：

```text
Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

## LivLiv Player

- 来源：LivLiv Player（https://github.com/livliv-dev/player）
- 许可：Apache License, Version 2.0（全文见上文「Paseo」一节）

`crates/puppet`（分层角色的渲染器）移植了它的运行时 `src/runtime/puppet.ts` 与 `idle.ts`：网格格子、头部椭球的转动、头发与身体的权重场与弹簧、身体滞后与呼吸、下巴随嘴帧下移、眼睛压扁与眼珠裁切、嘴帧的滞回、表情与眉毛的绘制顺序、链条的绳子模拟与待机动作；角色包的 `model.json` 沿用它 model format v4（`schema/livliv-model-v4.json`）的字段名。改动：用 CPU 三角形光栅代替 WebGL2，眼珠的模板与软遮罩合成一张屏幕空间的覆盖图；格式头改成 `baocut-puppet`，不读 keyforms；随机的部分改由动作轨或固定种子的待机动作给出；物理改为固定 1/120 秒步长从 0 秒重放并存快照，任意时刻 seek 结果相同（`crates/puppet/src/lib.rs` 开头与 `docs/spec/puppet-format-spec.md` §7）。

内置 skill `virtual-host` 移植、改写了它的几处算法：`scripts/lipsync.mjs` 的人声频段音量包络（`speech.ts` 的 `envelope()`）、元音音色线索（`vowel.ts`）与音节起点判据（`talk.ts`）；眨眼、视线与呼吸不再由脚本定时刻，交给 `crates/puppet` 的待机动作。改动写在各文件开头与相应函数的注释里。BaoCut 没有使用、也不分发它 `characters/` 目录下的角色（那些不在 Apache-2.0 之内），测试用的角色是合成的。它的 NOTICE：

```text
LivLiv Player
Copyright 2026 LivLiv

This product includes software developed by LivLiv (https://livliv.ai).
```

## ICU 汉字转写数据

内置 skill `virtual-host` 的 `scripts/pinyin-table.mjs`（汉字 → 不带声调的拼音）由 `scripts/pinyin-table/generate.ts` 从 macOS Foundation 自带的 ICU Han-Latin 转写生成，内容来自 ICU 的转写数据。

- 来源：ICU（https://github.com/unicode-org/icu）
- 许可：Unicode License V3

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 2016-2025 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```
