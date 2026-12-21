# コードブロックの高コントラストテーマの設計

ステータス（設計） 完了

## 設定と描画（R1・R2・R5）

- `SettingsPanel.svelte` の既存のラベル付き `select` に 2 件を追加する。テーマ名は日英共通とし、横幅が足りないときは選択欄をラベルの下に送る。設定用に Shiki を取り込まない。
- `settings.codeTheme` に従来どおり文字列で保存する。設定の移行は不要。本文と Git 履歴の Markdown 表示は既存のレンダラーを共有する。
- [ADR-008](../../../docs/decisions/ADR-008-20260708-Shikiハイライト対応言語を限定する.md) の個別読み込みを維持する。`highlighter.ts` の `HIGHLIGHT_THEME_LOADERS` に既存依存の `@shikijs/themes` から各 ID の固定パスを動的 import する関数を追加する。保存値をパスに展開しない。`Object.hasOwn` で対象外のテーマを `dark-plus` に戻し、未対応言語のテキスト表示と障害時のエスケープを維持する。

## 表示と出力（R3・R4）

| 選択肢 | 保存 ID | Shiki の背景 | 画面の行番号 |
| --- | --- | --- | --- |
| GitHub Dark High Contrast | `github-dark-high-contrast` | `#0a0c10` | `#97a9b2` |
| GitHub Light High Contrast | `github-light-high-contrast` | `#ffffff` | `#60727c` |

- 構文色は Shiki の定義をそのまま使う。本文と Git 履歴の左右のペインには共通の `.document-content` がある。`body.css` の `screen and (forced-colors: none)` で既存の明暗別の行番号セレクターに新テーマのクラスを加える。強制配色時は既存の `CanvasText` と WebView2 の配色変換に従う。
- GitHub Light High Contrast の白い背景では、ポインター操作時のコピーアイコンが 1.48:1、完了メッセージが 1.74:1 になる。このテーマに限り、コード直後のコピーボタンにもフォーカス時と同じアプリの前景色と不透明な背景色を使う。
- 行番号は引き続き疑似要素で表示する。コピーする文字列、検索、印刷の `print-color-adjust: exact`、HTML 保存時のサニタイズ済み本文とインライン色に手を加えない。

## 検証方法

通常配色ではコードの空白以外の文字と背景の相対輝度からコントラスト比を求め、丸める前に判定する。[読書時間](../../../docs/accessibility/assessment-20261219.md#コードの配色)と[写真の時刻](../../../docs/accessibility/stage-c/field-notes.md)の TypeScript 例に加え、対応する各言語の短い例を比較する。WebView2 では画面に適用された構文色と行番号を測り、強制配色の切り替えはエミュレーションと実際の OS 設定変更を区別して記録する。

印刷の E2E では、印刷用メディアの指定とスタイルの取得に同じ CDP 接続を使う。`matchMedia("print")` を確認してから新 2 テーマの画面と印刷の色を比較し、検証後に画面表示へ戻す。既存の本文フォーカスや操作部の印刷確認にもこの手順を使う。
