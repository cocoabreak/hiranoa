# ダークテーマの拡大操作バーの設計

ステータス（設計） 完了

## 枠色の指定（R1・R2）

[Lightbox.svelte](../../../app/src/lib/components/Lightbox.svelte) の `.controls` と `.close` は 1 px の枠、地色、影を共有する。地色を明るくすると「全体表示」の背景と区別しにくくなるため、操作バーの `border-color` だけを上書きする。

- `@media screen and (forced-colors: none)` の中で `:global(.dark) .controls` を指定する。アプリが解決したテーマに従い、ライト表示、強制配色、印刷には適用しない。
- [アプリの配色](../../../app/src/app.css)の `--border` 60% と `--muted-foreground` 40% を `color-mix` で sRGB 空間で混ぜる。既定の地色 `#172221` に対し、枠は `#30423e`（1.53:1）から `#5d706b`（3.10:1）になる見込み。色の値は提案時の WebView2 の画面から採取した。

## 検証方法（R1〜R3）

配色の E2E で実際の操作バーの枠と地色を取得し、相対輝度から求めた比を丸めずに判定する。ライトテーマの枠とダークテーマの「閉じる」も確認する。

[図・画像の既存操作](../lightbox-and-screen-reader/requirements.md)と配置は変更しない。既存の操作テストに加え、Windows 開発版で[写真の仕分け](../../../docs/accessibility/stage-c/field-notes.md)の図と画像を開き、通常幅と狭い幅で表示、フォーカス、本文への復帰を確認する。強制配色は WebView2 のエミュレーションと OS の設定変更を区別して記録する。
