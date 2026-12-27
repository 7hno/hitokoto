# Hitokoto Tatoeba 真人示例句包

15 句带真人录音的日语示例句，来自 [Tatoeba](https://tatoeba.org)，供「ひとこと Hitokoto」替换/补充临时合成示范。挑选日期：2026-12-27。

## 结构

- `pack.json`：每条含 `id`（Tatoeba 句子 ID）、`text`、`reading`（假名读音，源自 Tatoeba 注音转写）、`translation`（中文）、`audio`（相对路径）、`audio_id`、`audio_url`、`source`（Tatoeba 句子页）、`speaker`（录音者）、`license`、`level`（beginner/intermediate/advanced）、`target`（学习目标点）。
- `audio/{句子ID}.mp3`：真人录音，48 kbps 单声道 MP3，已逐个验证可下载、非空、为有效音频文件（11–23 KB）。

## 许可与署名（重要）

- 15 条录音许可均为 **CC BY-NC 4.0**（录音者 yomi 14 条、Mizu 1 条），经 Tatoeba 句子 API 与官方导出表 `sentences_with_audio.csv` 双重核对一致。
- CC BY-NC 4.0 含义：可自由复制、改编、再分发，但**必须署名、且不得用于商业目的**。若 Hitokoto 将来收费或商业化，这批音频需替换或另行取得许可。
- 建议在 App 内每条示例句旁或资料库页统一标注：
  > 示例句与录音来自 Tatoeba（https://tatoeba.org），录音者 yomi / Mizu，许可 CC BY-NC 4.0。
  并保留每条的 `source` 链接可回溯原句。
- Tatoeba 句子文本本身为 CC BY 2.0 FR；中文译文多数来自 Tatoeba，`translation_source: "editorial"` 的 5 条为本包自译/改译（原站无简体中文译文或译文不贴切）。

## 选句梯度

- beginner（5）：购物问价、问路、车站邀请、约定碰面、生活词汇（かばん）——新手 3 分钟听懂一个词。
- intermediate（5）：先に、待ってる、行きたい、寝坊、聞いたことある。
- advanced（5）：ちゃう、のに+ちゃった、たら、なら+否定、ばいい。

注：原目标中的「〜ば〜ほど（越…越…）」在 Tatoeba 未找到带开放许可真人录音的句子（搜过 聴けば/聞けば聞くほど/すればするほど/考えれば考えるほど 均无），本包以条件句（たら/なら/ばいい）替代；该结构建议继续用合成示范并标注，或后续另找素材。

## 清单

| ID | 原文 | 录音者 | 许可 | 等级 |
|---|---|---|---|---|
| 3845893 | すみません、これいくらですか？ | Mizu | CC BY-NC 4.0 | beginner |
| 3549611 | 出口はどこですか？ | yomi | CC BY-NC 4.0 | beginner |
| 3623504 | 駅まで一緒に行かない？ | yomi | CC BY-NC 4.0 | beginner |
| 3978901 | 明日どこで会おうか？ | yomi | CC BY-NC 4.0 | beginner |
| 3565442 | かばん開いてますよ。 | yomi | CC BY-NC 4.0 | beginner |
| 886077 | お風呂先に入るね。 | yomi | CC BY-NC 4.0 | intermediate |
| 1656230 | バス停で待ってるよ。 | yomi | CC BY-NC 4.0 | intermediate |
| 4517157 | どっか行きたいとこある？ | yomi | CC BY-NC 4.0 | intermediate |
| 3699925 | ごめん、寝坊したから30分遅れる。 | yomi | CC BY-NC 4.0 | intermediate |
| 3562101 | この曲聞いたことある？ | yomi | CC BY-NC 4.0 | intermediate |
| 3169535 | ごめん、起こしちゃった？ | yomi | CC BY-NC 4.0 | advanced |
| 3169741 | お金ないのにまた本買っちゃった。 | yomi | CC BY-NC 4.0 | advanced |
| 3714591 | 眠くなったら言ってね。 | yomi | CC BY-NC 4.0 | advanced |
| 3523976 | トムが行くなら私は行かない。 | yomi | CC BY-NC 4.0 | advanced |
| 2960834 | 明日は何時に迎えに行けばいい？ | yomi | CC BY-NC 4.0 | advanced |
