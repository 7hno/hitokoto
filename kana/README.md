# Hitokoto 五十音真人音频素材包

供「ひとこと Hitokoto」五十音点读离线播放，替代系统 TTS。初版整理日期：2026-12-27；v0.2 补全更新日期：2026-12-29。

## v0.2 更新说明（2026-12-29）

- 实到 **102 个 MP3 文件**，整包约 338.4 KB，全部来自同一位录音者 **Fukujinzuke**（Lingua Libre / Wikimedia Commons，许可 **CC BY 4.0**）。
- 原缺的 23 个核心拗音与 9 个额外拗音（`gyu, gyo, ju, bya, byu, byo, pya, pyu, pyo`）已于 2026-12-28 补录齐全，`pack.json` 中 `missing` 与 `missingExtra` 均已清空，项目 `MISSING_KANA_AUDIO` 已置空。
- 复用关系保持不变：`を` 用 `wo.mp3`（亦可复用 `o.mp3`），`ぢ` 复用 `ji.mp3`，`づ` 复用 `zu.mp3`。

## 初版背景记录（2026-12-27）

- 实到 **70 个文件**，其中对齐项目 92 音清单 **69 个**，另含额外 `wo.mp3`（を）。
- 清音 45/45、浊音/半浊音 23/23 全齐；拗音仅 `cha`（ちゃ）1/24。
- **缺 23 个拗音**：kya, kyu, kyo, sha, shu, sho, chu, cho, nya, nyu, nyo, hya, hyu, hyo, mya, myu, myo, rya, ryu, ryo, gya, ja, jo。
- 额外想收的 gyu, gyo, ju, bya, byu, byo, pya, pyu, pyo 同样无同录音者单音录音，一并列入 `pack.json` 的 `missingExtra`。
- 缺口没有用其他人声或 TTS 混拼。程序接入时这 23 个应走降级（暂无真人音/系统朗读），不要假装齐全。

## 音源与许可

- 录音者：**Fukujinzuke**，同一位录音者整套。
- 来源：Wikimedia Commons 上的 Lingua Libre 日语发音录音，文件形如 `File:LL-Q5287 (jpn)-Fukujinzuke-あ.wav`；每条真实来源页在 `pack.json` 的 `sourceUrl`，原始音频直链在 `sourceAudioUrl`。
- 录音者主页自述为向 Lingua Libre 与 Wikimedia Commons 贡献日语发音录音：https://commons.wikimedia.org/wiki/User:Fukujinzuke
- 许可：**CC BY 4.0**（https://creativecommons.org/licenses/by/4.0/），70 条逐条经 Commons API 核对 `LicenseShortName = CC BY 4.0`，文件页含 `{{cc-by-4.0}}` 模板。可复制、改编、再分发（含商业），须署名并标注改动。
- 建议写入 App「关于与音频素材致谢」：
  > 五十音录音：Fukujinzuke（Lingua Libre / Wikimedia Commons），许可 CC BY 4.0。已裁剪首尾静音、统一响度并转码为 MP3。
- 复用关系：を 用 `wo.mp3`（也可复用 `o.mp3`），ぢ 复用 `ji.mp3`，づ 复用 `zu.mp3`。

## 为什么不用另外两套

- Hugging Face `arsalan-anwari/kana-sounds`：147 音全齐（含全部拗音）、单人声，数据集页声称录音来自 FUN Japanese Learning 且为 CC BY 4.0；但在 FUN Japanese Learning 官网未查到任何 CC 授权声明，无法追溯原始权利人授权。按「可合法公开分发」标准不采用，避免把商业站音源当开放许可再分发。若日后拿到站方书面授权或官网授权页，可整套替换并补齐拗音。
- Wikimedia Commons Hakatanoshio117117 套（Category: Audio files of hiragana）：Public domain，但缺 ka、so 且无拗音，单条 2–3.8 秒、静音占比高，覆盖与一致性都不如本套，故不采用，也未与本套混拼。

## 结构与接入

- `audio/<romaji>.mp3`：如 `audio/a.mp3`、`audio/shi.mp3`、`audio/cha.mp3`，文件名严格对齐项目 romaji 字段。
- `pack.json`：顶层含总数、缺口清单、署名文本与音频规格；`items[]` 每条含 `hira`、`romaji`、`group`（seion/dakuon/yoon/extra）、`required`、`file`、`speaker`、`license`、`licenseUrl`、`sourceUrl`、`sourceFile`、`sourceAudioUrl`、`durationSec`、`bytes`、`meanVolumeDb`、`maxVolumeDb`、`sha256`。
- `missing[]` / `missingExtra[]`：缺口清单，含 romaji 与 hira，方便程序做降级判断与后续补录对照。

## 转码参数与实测

- 源文件：WAV，48 kHz、单声道、16-bit，单条约 0.67–0.73 秒，首尾为数字静音、无明显底噪。
- 处理：`silenceremove` 裁首尾静音（阈值 -45 dB，保留少量气口）→ `loudnorm I=-16 LUFS, TP=-1.5 dB, LRA=11` 统一响度 → 头部加 60 ms、尾部加 120 ms 静音垫，避免点读起音突兀 → MP3（libmp3lame）单声道、44.1 kHz、48 kbps，iPhone Safari 原生可播。
- 成品实测：70 个文件全部可解码；时长 0.47–0.65 秒（中位 0.55 秒），单文件 2.9–4.0 KB（源录音本身短，故低于 4–8 KB 的粗估，音质参数未降），整包音频约 230 KB；峰值约 -1.5 至 -2.7 dB，无爆音削波。

## 清单

清音（45）：a i u e o / ka ki ku ke ko / sa shi su se so / ta chi tsu te to / na ni nu ne no / ha hi fu he ho / ma mi mu me mo / ya yu yo / ra ri ru re ro / wa n

浊音/半浊音（23）：ga gi gu ge go / za ji zu ze zo / da de do / ba bi bu be bo / pa pi pu pe po

拗音（1/24）：cha

额外（1）：wo

缺失拗音（23）：kya kyu kyo / sha shu sho / chu cho / nya nyu nyo / hya hyu hyo / mya myu myo / rya ryu ryo / gya / ja jo
