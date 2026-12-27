# Hitokoto Tatoeba 真人示例句包

50 句带真人录音的日语示例句，来自 [Tatoeba](https://tatoeba.org)，供「ひとこと Hitokoto」替换/补充临时合成示范。挑选日期：2026-12-27（首批 15 句 + 扩充 35 句）。

## 结构

- `pack.json`：每条含 `id`（Tatoeba 句子 ID）、`text`、`reading`（假名读音，源自 Tatoeba 注音转写）、`translation`（中文）、`translation_source`（tatoeba/editorial）、`audio`（相对路径）、`audio_id`、`audio_url`、`audio_bytes`、`source`（Tatoeba 句子页）、`speaker`（录音者）、`license`、`level`（beginner/intermediate/advanced）、`target`（学习目标点/场景）。
- `audio/{句子ID}.mp3`：真人录音 MP3，已逐个验证可下载、非空、可解码且时长合理。

## 许可与署名（重要）

- 50 条录音许可分布：CC BY-NC 4.0 50 条；录音者分布：Mizu 10 条, yomi 38 条, huizi99 2 条。许可经 Tatoeba 官方导出表 `sentences_with_audio.csv` 与句子 API（音频作者）双重核对一致，只收开放许可。
- CC BY-NC 4.0 含义：可自由复制、改编、再分发，但**必须署名、且不得用于商业目的**。若 Hitokoto 将来收费或商业化，这批音频需替换或另行取得许可。
- 建议在 App 内资料库/关于页统一标注（不必在主界面逐条展示）：
  > 示例句与录音来自 Tatoeba（https://tatoeba.org），录音者 Mizu, yomi, huizi99，许可 CC BY-NC 4.0。
  并保留每条的 `source` 链接可回溯原句。
- Tatoeba 句子文本本身为 CC BY 2.0 FR；中文译文多数来自 Tatoeba，`translation_source: "editorial"` 的 12 条为本包自译/改译（原站无简体中文译文或译文不贴切）。

## 选句梯度

- beginner（17）：购物、问路、天气、学校、喜好、电影时间、刷卡、失物、周末约定、感谢等 N5 生活短句。
- intermediate（18）：てる、たい、から、ように、かなあ 等 N4 口语，覆盖吃饭、身体、工作、学习、迟到道歉。
- advanced（15）：たら/なら/だったら/場合は 条件、てもらう/いただく 授受、によると、どきゃ 缩略等 N3 结构。

注：「〜ば〜ほど（越…越…）」在 Tatoeba 仍未找到带开放许可真人录音的句子，该结构建议继续用合成示范并标注，或后续另找素材。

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
| 3169535 | ごめん、起こしちゃった？ | yomi | CC BY-NC 4.0 | advanced |
| 3169741 | お金ないのにまた本買っちゃった。 | yomi | CC BY-NC 4.0 | advanced |
| 3714591 | 眠くなったら言ってね。 | yomi | CC BY-NC 4.0 | advanced |
| 3523976 | トムが行くなら私は行かない。 | yomi | CC BY-NC 4.0 | advanced |
| 2960834 | 明日は何時に迎えに行けばいい？ | yomi | CC BY-NC 4.0 | advanced |
| 3562101 | この曲聞いたことある？ | yomi | CC BY-NC 4.0 | intermediate |
| 201726 | トイレはどこですか。 | yomi | CC BY-NC 4.0 | beginner |
| 224884 | コーヒーをください。 | huizi99 | CC BY-NC 4.0 | beginner |
| 171591 | 今日は暑いですね。 | yomi | CC BY-NC 4.0 | beginner |
| 2562842 | 雨降ってる？ | yomi | CC BY-NC 4.0 | beginner |
| 4751207 | 学校はどうですか？ | Mizu | CC BY-NC 4.0 | beginner |
| 3643242 | 犬と猫どっちが好き？ | yomi | CC BY-NC 4.0 | beginner |
| 4265918 | 映画は何時に始まりますか。 | Mizu | CC BY-NC 4.0 | beginner |
| 2499122 | 音楽はお好きですか？ | Mizu | CC BY-NC 4.0 | beginner |
| 398975 | クレジットカードは使えますか。 | yomi | CC BY-NC 4.0 | beginner |
| 4769900 | これ誰の傘ですか？ | Mizu | CC BY-NC 4.0 | beginner |
| 3024516 | 今週末は暇？ | yomi | CC BY-NC 4.0 | beginner |
| 81557 | 本当にありがとう。 | yomi | CC BY-NC 4.0 | beginner |
| 3454112 | 最近何か映画見た？ | yomi | CC BY-NC 4.0 | intermediate |
| 3836789 | 早く週末にならないかなあ。 | yomi | CC BY-NC 4.0 | intermediate |
| 3635215 | おいしいもの食べたい。 | yomi | CC BY-NC 4.0 | intermediate |
| 3698231 | 久しぶりに運動したからめっちゃ疲れた。 | yomi | CC BY-NC 4.0 | intermediate |
| 2309936 | 相変わらず忙しいの？ | yomi | CC BY-NC 4.0 | intermediate |
| 2456854 | ゆっくり休んでね。 | yomi | CC BY-NC 4.0 | intermediate |
| 3615494 | 試験頑張ってね。 | yomi | CC BY-NC 4.0 | intermediate |
| 3596349 | すみません、宿題忘れました。 | Mizu | CC BY-NC 4.0 | intermediate |
| 2992030 | 午後の会議、出る？ | yomi | CC BY-NC 4.0 | intermediate |
| 2993260 | 風邪引かないようにね。 | yomi | CC BY-NC 4.0 | intermediate |
| 126656 | 遅刻して申し訳ありません。 | Mizu | CC BY-NC 4.0 | intermediate |
| 3023122 | 何食べてるの？ | yomi | CC BY-NC 4.0 | intermediate |
| 3715087 | このセーターどう思う？ | yomi | CC BY-NC 4.0 | intermediate |
| 3616403 | 顔色悪いけど大丈夫？ 病院行った方がいいんじゃない？ | yomi | CC BY-NC 4.0 | advanced |
| 4272099 | そうしていただけると助かります。 | Mizu | CC BY-NC 4.0 | advanced |
| 3782782 | 言いたくないことは言わなくていいからね。 | yomi | CC BY-NC 4.0 | advanced |
| 4715763 | もっと早く来てくれたらよかったのに。 | yomi | CC BY-NC 4.0 | advanced |
| 3652135 | 簡単に自己紹介してもらってもいいですか？ | yomi | CC BY-NC 4.0 | advanced |
| 3839688 | 私だったらやらないけどなあ。 | yomi | CC BY-NC 4.0 | advanced |
| 2948351 | この方法ならきっとうまくいきます。 | Mizu | CC BY-NC 4.0 | advanced |
| 3569901 | 説明書ちゃんと読んどきゃよかった。 | yomi | CC BY-NC 4.0 | advanced |
| 2237946 | 天気予報によると明日は晴れです。 | Mizu | CC BY-NC 4.0 | advanced |
| 78697 | 来れない場合は、できるだけ早く連絡してください。 | huizi99 | CC BY-NC 4.0 | advanced |
