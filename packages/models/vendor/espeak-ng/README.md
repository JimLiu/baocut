# eSpeak NG（macOS arm64）

audio.cpp 的一部分语音模型（Piper、sanoTTS、Inflect、KittenTTS、kale-tts、ZipVoice，以及 Kokoro 的非中文声音）靠 eSpeak NG 把文字转成音素。上游没有可以随应用使用的 macOS 动态库，这一份由 BaoCut 从官方源码构建，安装用到它的模型时才下载（[架构设计 §12.9](../../../../docs/architecture/architecture-design.md)），不随安装包分发：

| 文件 | 大小 | sha256 |
| --- | --- | --- |
| `espeak-ng-1.52.0-darwin-arm64.tar.gz` | 9366150 | `e7a9f0390922de18380bbf058188efe6dce767ae31e8b90a420dc2a44a01ce8d` |
| 其中的 `libespeak-ng.dylib` | 454640 | `1eb2862d59267dcef3cb7058c79aa63ab074891300b62670efca5b82eede1357` |
| `espeak-ng-1.52.0.tar.gz`（对应源码） | 17739803 | `bb4338102ff3b49a81423da8a1a158b420124b055b60fa76cfb4b18677130a23` |

压缩包里是动态库、`espeak-ng-data/`（发音数据，整棵解开）与上游的 `COPYING*`。压缩包不进仓库；登记（地址、大小、sha256）在 [`espeak-component.ts`](../../src/espeak-component.ts)。

## 发布

下载地址指向 BaoCut 仓库的发布页 `espeak-ng-v1.52.0`。**这个发布页上传好之前，不能发布登记了它的 BaoCut 版本**：靠 eSpeak NG 的模型会装不上，Kokoro 只能用中文声音。

eSpeak NG 是 GPL-3.0-or-later，分发二进制就要同时给出对应源码：上表的源码包、本目录的 `build-macos.sh` 与二进制放在同一个发布页。建发布页时带 `--latest=false`，它不是应用版本，不能成为仓库的 Latest。发布过的文件内容不可变；换了构建就换文件名并更新登记。

## 来源与构建

- 上游：[espeak-ng/espeak-ng](https://github.com/espeak-ng/espeak-ng) 标签 `1.52.0` 的源码包。脚本只改一处 CMake：上游在 `USE_LIBSONIC=OFF` 时仍会在配置阶段下载 Sonic 源码，改成听从这个开关。
- 只要文字转音素：关掉音频输出、MBROLA、Klatt 与 Sonic。最低 macOS 14.0。
- 签名：随包引擎开着 hardened runtime 与库校验，只加载同一个 Apple 团队签名的动态库，所以要用发布 BaoCut 的 Developer ID 证书签。引擎的权限不放宽。

需要 Xcode 命令行工具、CMake 与 Ninja；输出放仓库外：

```bash
packages/models/vendor/espeak-ng/build-macos.sh <espeak-ng-1.52.0.tar.gz> <输出目录> <证书指纹>
```

产物不是逐字节可重现：签名带时间戳；上游编译字典时用不稳定的排序，每次约有十个 `*_dict` 的条目顺序不同，内容相同。

## 2026-12-26 的验证

用正式签名方式签的随包引擎（audio.cpp 0.9.9）加载压缩包里的库，并用沙箱屏蔽 `/opt/homebrew` 与 `/usr/local`，确认没有用到本机另装的 eSpeak NG：

- Kokoro、sanoTTS、Piper、Inflect、kale-tts、KittenTTS、ZipVoice 都能合成；换成临时签名的库时引擎报 `Could not load eSpeak-ng`。
- 用语音识别核对内容：六个模型的英语，Kokoro 的中、英、西、法、意、葡语都对。Kokoro 印地语能合成，内容没有核对。
