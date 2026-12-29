# Hitokoto 五十音真人音频素材包

供「ひとこと Hitokoto」五十音点读与听辨离线播放，替代系统 TTS。

## 当前状态（v0.2，2026-12-29）

- **独立 MP3 数量**：102 个（全部可解码、已逐条核对 SHA-256 与 Commons 元数据）。
- **页面点读格总数**：104 格（清音 46 + 浊/半浊音 25 + 拗音 33），全部直连本地真人录音。
- **拗音覆盖**：33/33（11 行完整拗音，含 `ぎゃ / じゃ / びゃ / ぴゃ` 四行）。
- **音频总大小**：346,556 字节，约 338.4 KiB。
- **单条时长范围**：0.470 至 0.679 秒。
- **缺失清单**：`pack.json` 中 `missing`、`missingExtra` 以及运行时 `MISSING_KANA_AUDIO` 均为空集。
- **复用关系**：`を` 使用独立录音 `wo.mp3`（亦可复用 `o.mp3`），`ぢ` 复用 `ji.mp3`，`づ` 复用 `zu.mp3`。

## 音源与许可

- **录音者**：[Fukujinzuke](https://commons.wikimedia.org/wiki/User:Fukujinzuke)（同一位录音者整套 102 音）。
- **来源**：Wikimedia Commons 上的 Lingua Libre 日语发音录音，文件形如 `File:LL-Q5287 (jpn)-Fukujinzuke-あ.wav`；102 条原始来源页与音频直链均记录于本目录 [`pack.json`](./pack.json) 的 `sourceUrl` 与 `sourceAudioUrl`。
- **许可**：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，102 条均经 Wikimedia Commons API 核对 `LicenseShortName = CC BY 4.0`，可复制、改编与再分发，须署名并标注改动。
- **App 内致谢位置**：集中收纳在「资料库 -> 备份与关于 -> 关于与音频素材致谢」折叠区，包含录音者主页、CC BY 4.0 协议与 `./kana/pack.json` 全部录音来源清单链接；不在五十音主学习界面重复展示来源与许可信息。

## 当前清单（v0.2，共 102 个独立 MP3）

- **清音（45 + 1 独立 `wo`）**：a i u e o / ka ki ku ke ko / sa shi su se so / ta chi tsu te to / na ni nu ne no / ha hi fu he ho / ma mi mu me mo / ya yu yo / ra ri ru re ro / wa wo n
- **浊音 / 半浊音（23，含 `ぢ -> ji` 与 `づ -> zu` 复用共 25 格）**：ga gi gu ge go / za ji zu ze zo / da de do / ba bi bu be bo / pa pi pu pe po
- **拗音（33，11 行全齐）**：
  - kya kyu kyo / sha shu sho / cha chu cho / nya nyu nyo / hya hyu hyo / mya myu myo / rya ryu ryo
  - gya gyu gyo / ja ju jo / bya byu byo / pya pyu pyo
- **缺失清单**：无（0 项）。

## 转码参数与目录结构

- **源文件**：WAV，48 kHz、单声道、16-bit，首尾为数字静音、无明显底噪。
- **处理流程**：`silenceremove` 裁首尾静音（阈值 -45 dB，保留少量气口） -> `loudnorm I=-16 LUFS, TP=-1.5 dB, LRA=11` 统一响度 -> 头部加 60 ms、尾部加 120 ms 静音垫避免起音突兀 -> MP3（`libmp3lame`）单声道、44.1 kHz、48 kbps，适配 iPhone Safari 原生离线播放。
- **文件结构**：
  - `audio/<romaji>.mp3`：文件名严格对齐项目 `romaji` 字段（`を` 对齐 `wo.mp3`）。
  - `pack.json`：顶层含版本、总数、空缺口清单、署名与音频规格；`items[]` 含每条录音的 `hira / romaji / group / file / speaker / license / sourceUrl / sourceAudioUrl / durationSec / bytes / sha256`。

## 历史记录（v0.1，2026-12-27）

- **初版实到数量**：70 个独立 MP3（整包约 230 KB，单条时长 0.47 至 0.65 秒）。其中清音 45/45、浊/半浊音 23/23、额外 `wo.mp3` 1 个，拗音仅 `cha` 1 音。
- **初版缺口**：当时缺 23 个核心拗音（`kya kyu kyo / sha shu sho / chu cho / nya nyu nyo / hya hyu hyo / mya myu myo / rya ryu ryo / gya / ja jo`）及 9 个额外拗音（`gyu gyo ju / bya byu byo / pya pyu pyo`）；缺口未混拼其他人声或 TTS，运行时通过 `MISSING_KANA_AUDIO` 降级系统朗读。2026-12-28 由 Fukujinzuke 在 Lingua Libre 补录全部 32 音后升级至 v0.2。
- **选型排除记录（备查）**：
  - Hugging Face `arsalan-anwari/kana-sounds`：在原始网站 FUN Japanese Learning 未查到 CC 授权声明，无法追溯合法再分发授权，故不采用。
  - Wikimedia Commons `Hakatanoshio117117` 套：缺 `ka / so` 且无拗音，单条 2 至 3.8 秒静音占比过高，一致性不足，故不采用。
