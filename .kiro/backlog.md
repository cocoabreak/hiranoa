# バックログ（アイデア・保留事項）

検討中の案と保留の理由を記録する。具体化した要望や不具合は [GitHub Issues](https://github.com/cocoabreak/hiranoa/issues) で管理し、着手時に [機能ごとの要求定義](specs/) を作成する。

実装済みの項目は末尾にまとめた。バージョンごとの変更履歴は [CHANGELOG](../CHANGELOG.md) を参照。

## 検討候補

### アクセシビリティ

2026-12-22 に第3段階 3-C で[アクセシビリティ基本方針を採用](../docs/decisions/ADR-012-20261222-アクセシビリティ基本方針.md)した。[ガイドライン](../docs/accessibility.md)に 6 つの設計原則と 3 段階の判断基準を、[全 28 項目との対応表](../docs/accessibility/policy-3c.md)に変更時の判断例をまとめた。

3-D では[変更別の確認方法](../docs/accessibility/verification.md)を開発規約と既存レビューに組み込み、[Windows リリース QA](../docs/releases/windows-accessibility-qa.md)の手順を[開発版で試行](../docs/accessibility/trial-20261222-3d.md)した。

3-D で見つけた[ダークテーマの設定見出しの枠](../docs/accessibility/trial-20261222-3d.md#設定見出しのフォーカス枠)は[設定画面内で改善した](specs/settings-summary-focus/tasks.md)。

[第4段階 4-A の実機調査](../docs/accessibility/assessment-20261222-4a.md)で見つかった[目次移動中の F6](specs/toc-jump-document-focus/tasks.md)、[長い名前の識別](specs/long-file-name-accessibility/tasks.md)、[再起動後の読書位置](specs/session-reading-position/tasks.md)を改善した。続いて[エクスプローラーの全文表示](specs/explorer-full-name-hover/tasks.md)と[本文のフォーカス表示](specs/document-focus-visibility/tasks.md)を改善した。手動再評価で 3 場面とも ◎ となり、**[4-A-12 で 4-A を完了](../docs/accessibility/status-20261223-4a.md)**。Windows の拡大設定で確認した範囲で 005 を対応済みに変更し、020・024 は対応済みを維持した。

- [4-B-1〜4-B-5 の実機調査](../docs/accessibility/assessment-20261223-4b.md)を実施。[タブ切り替え後の文書名と位置の通知](specs/tab-switch-announcement/tasks.md)、[目次到着後の見出し名の聞き直し](specs/toc-arrival-announcement/tasks.md)、[同名タブの親フォルダーの説明](specs/same-name-tab-location/tasks.md)、[フォルダー選択後のツリーへの移動](specs/folder-selection-tree-focus/tasks.md)、[起動時の復元案内](specs/session-restore-prompt-accessibility/tasks.md)を実装。
- [4-B-6〜4-B-8 の追加調査と総合確認](../docs/accessibility/assessment-20261224-4b-follow-up.md)後、[手動評価](../docs/accessibility/evaluation-4b-completion.md)は 5 場面とも ◎。追加実装なしで **[4-B-9 で 4-B を完了](../docs/accessibility/status-20261224-4b.md)**。Windows の主要操作について 006 を対応済みに変更。007 は一部対応を維持し、ナレーターの読み飛ばしの条件と他の支援技術での確認を残す。
- [4-C-1〜4-C-5 の実機調査](../docs/accessibility/assessment-20261226-4c.md)で、Windows のアニメーション効果オフでの動きの軽減を確認。オンで未描画の縦長の Mermaid 図をまたぐと、目次・検索・本文リンクの目的地が画面外に残った。3 経路の到着位置を優先して検討する。008 の再評価と完了判定は総合確認・手動評価後に行う。
- Windows のコントラストテーマを実際に適用し、ツリーの行と本文の枠・目印を確認する。
- [横長の表](../docs/accessibility/assessment-20261223-4a-follow-up.md#4-a-6-横長の表の照合)では列見出しの追従条件を維持し、横移動時に時刻の取り違えや列名の探し直しが生じたら再検討する。

[3-A](../docs/accessibility/status-20261220-3a.md)から[3-B 改善後](../docs/accessibility/status-20261222-3b.md)までの変化を記録した。[3-B の改善候補](../docs/accessibility/assessment-20261220-3b.md#残る課題と優先順位)は[9 件すべて実装済み](../docs/accessibility/status-20261222-3b.md#9件の改善と検証)で、[検索後の復帰を含む 3-B の完了を確認](../docs/accessibility/assessment-20261222-3b-completion.md)した。

[第2段階 C の改善候補](../docs/accessibility/assessment-20261219-c.md#実施順の案)のうち、第1グループは[操作位置の視認性向上](specs/focus-and-pane-visibility/requirements.md)、第2グループは[閲覧位置の保持とナビゲーション履歴の統合](specs/reading-position-restoration/requirements.md)、第3グループは[配色と目印の視認性向上](specs/color-and-marker-visibility/requirements.md)、第4グループは[図・画像の拡大操作と読み上げの改善](specs/lightbox-and-screen-reader/requirements.md)で対応した。

### 性能改善 — タブ復帰時のサニタイズ済みHTMLの再利用

コードブロックを含む長文など、通常の描画処理を通る文書では、別のタブから戻るたびに Markdown の変換と HTML のサニタイズを繰り返す。直前に表示した文書に戻ったとき、本文と描画設定が同じなら、サニタイズ済みHTMLを再利用できるか検討する。

- **効果の確認**　同じ文書で、タブを選んでから本文が見えるまでの時間とメモリ使用量を、再利用の有無で比較する。保持件数や容量の上限も検討する。
- **再利用の条件**　本文や描画設定（コードのテーマ、行番号の表示、レンダラーの有効・無効など）が変わったら古い結果を使わない。外部画像には表示時点の設定と文書ごとの許可を適用する。見出し ID の割り当てや検索の強調表示はペインごとにやり直す。

関連実装は [Markdown の変換とサニタイズ](../app/src/lib/markdown/engine.ts) と [タブ切り替え時の表示処理](../app/src/lib/components/MarkdownViewer.svelte) を参照。

### 閲覧と操作

- **入力欄でのショートカット**　検索欄などに入力中は `Ctrl+Tab` によるタブ切り替えを抑止している。クイックオープンやコマンドパレットと同様に、入力中にも使える操作を増やすか検討する。[キー割り当て](../app/src/lib/commands/keymap.ts)・[入力中の判定](../app/src/routes/+page.svelte)
- **スライド表示**　Marp のように、見出しや区切りを使って Markdown をスライド単位で閲覧するモードを検討する。

### クロスプラットフォーム対応

[製品方針](steering/product.md) に従い Windows を最優先とする。Linux と macOS も配布済みで、サポートを広げる際に次の点を確認する。

- **macOS のショートカット**　ネイティブメニューと再読み込みは Cmd に対応している。通常のキー割り当てと Ctrl＋ホイールによる本文のズームにも Cmd を使えるようにするか検討する。
- **外部エディターの選択**　[ファイル選択フィルター](../app/src-tauri/src/commands/file/external_editor.rs) は全 OS で `exe`、`bat`、`cmd` に固定されている。Linux と macOS で拡張子のない実行ファイルを選べるよう、OS ごとの条件を検討する。
- **OS 別の動作確認**　[ネイティブ UI](specs/native-ui/tasks.md) などの確認項目を OS ごとに整理し、対象外の項目は `[-]` で区別する。Linux の WebKitGTK、macOS の WKWebView、インストーラーを含む配布版の検証範囲を、既存の Windows 開発版のスモークテストと分けて検討する。

## GitHub Issues で追跡中の関連項目

- [#16 Linux 配布版の実機検証](https://github.com/cocoabreak/hiranoa/issues/16) — [信頼ルートの判定](../app/src-tauri/src/commands/file/trusted_paths.rs) は Windows 中心。Linux でホームディレクトリ自体や `/etc`、`/usr` へのアクセス許可をどう扱うかを整理する。外部エディターの選択と WebKitGTK での表示も検証対象に含む。
- [#4 追加レンダラーの分離配布](https://github.com/cocoabreak/hiranoa/issues/4) — [現行のプラグイン](../app/src/lib/plugins/index.ts) はビルド時に収集する。PlantUML を例に、本体とは別に配布する方法と実行を許可するプログラムの制限を調査する。Kroki などの外部 API を使う場合は、送信を既定で無効にし、利用者の明示的な同意を得る方法や返却された SVG の検証方法を検討する。

## 保留

| 項目 | 保留の理由と再検討の条件 |
| --- | --- |
| カスタム CSS の Lightning CSS への移行 | 試験導入で画像表示の不具合とクリーンビルド時間の増加があり、[PostCSS を継続](specs/stability-hardening/design.md)している。画像の読み込み、CSP、サニタイズの回帰を個別に検証し、3 OS のビルド時間と配布サイズを比較できる段階で再検討する。 |
| AsciiDoc 対応 | [Markdown 専用ビューワーという方針](steering/product.md) を見直す際に再検討する。 |
| ページ内翻訳（Claude / Gemini / OpenAI / Bedrock） | 他のツールでも代替できる。外部 API に文書を送る場合は、利用者の明示的な同意と API キーの管理方法を整理する。 |

## 実装済み（参考）

### 文書を開く・移動する

| 項目 | 現在の動作 |
| --- | --- |
| [Windows シェル統合と CLI 入力](specs/windows-shell-integration/requirements.md) | 既定アプリを変えずに「Hiranoaで開く」を登録・解除できる。起動引数で Markdown、フォルダー、ZIP を指定できる。2回目以降の起動では既存ウィンドウを手前に戻し、渡されたパスをそこで開く。 |
| [最近使った項目](specs/recent-files/requirements.md) | ファイル・フォルダー・ZIP をそれぞれ最大10件保存する。ホームには最大3件を表示し、サイドバーで一覧を確認できる。履歴からの[個別削除](specs/ui-refinements/requirements.md)にも対応する。内蔵サンプルは履歴にも復元対象にも含めない。 |
| [クイックオープンとコマンドパレット](specs/quick-open-command-palette/requirements.md) | `Ctrl+P` でフォルダーや ZIP 内の Markdown をファイル名や相対パスから探せる。`Ctrl+Shift+P` でコマンドを検索・実行できる。どちらも部分一致とあいまい検索に対応し、候補を最大100件表示する。 |
| [ページ内検索](specs/in-file-search/requirements.md)と[結果一覧](specs/search-results-ui/requirements.md) | `Ctrl+F` で通常表示とソース表示を検索できる。通常表示では本文と元の Markdown の結果を統合し、太字・リンク・インラインコードをまたぐ語句も1件として扱う。結果は最大500件。 |
| [Wiki リンクのバックリンク](specs/wiki-backlinks/requirements.md)と[リンクインスペクター](specs/link-inspector/requirements.md) | フォルダーや ZIP 内の参照元・参照先・リンク切れを確認できる。リンクグラフは別ウィンドウで開ける。 |
| [フロントマターの表示](specs/frontmatter-display/requirements.md)と[属性検索](specs/frontmatter-knowledge/requirements.md) | YAML から選んだ属性を本文上部に表示できる。属性・タグ・出典 URL による検索と出典の逆引きに対応する。 |

### タブと作業状態

| 項目 | 現在の動作 |
| --- | --- |
| [タブ操作](specs/tab-operations/requirements.md)と[ピン留め](specs/tab-pin/requirements.md) | ピン留めしたタブは先頭にまとまり、`Ctrl+W` や一括クローズの対象外となる。各グループ内で並べ替えができる。実行中は、閉じたタブを両ペイン合わせて直近10件まで `Ctrl+Shift+T` で復元できる。 |
| [分割ビュー](specs/split-view/requirements.md)（[#25](https://github.com/cocoabreak/hiranoa/issues/25)） | 左右のペインでタブ・履歴・検索・閲覧位置を独立して管理する。狭い画面では構成を保ったまま操作中のペインを表示する。 |
| [Markdown ソース確認](specs/markdown-source-view/requirements.md) | ステータスバーからタブごとに通常表示と読み取り専用のソース表示を切り替え、表示ごとに閲覧位置を保持する。 |
| [セッション復元](specs/session-restore/requirements.md)と[復元対象の拡張](specs/session-restore-enhancement/requirements.md) | 再起動時は復元するかを確認し、再読み込み時は有効な保存状態を自動復元する。ペイン構成、タブ順、ピン留め、表示モード、閲覧位置、検索条件、エクスプローラーの展開状態を復元する。 |
| [ワークスペース](specs/workspace-layouts/requirements.md) | タブ、ペイン配置、倍率、サイドバーと目次の表示状態を名前付きレイアウトとして保存・切り替えできる。 |

### 描画と安全性

| 項目 | 現在の動作 |
| --- | --- |
| [大容量文書の確認](specs/large-markdown-warning/requirements.md)と[セーフモード](specs/large-document-safe-mode/requirements.md) | 5 MiB 以上 10 MiB 以下の文書は初回確認後にプレーンテキストと目次を表示する。通常表示には別途承認が必要で、承認は実行中のみ有効。10 MiB を超える文書は開かない。 |
| [ファイルアクセス](specs/security-hardening/requirements.md)と[信頼の復元](specs/persistent-explorer-trust/requirements.md) | Rust 側で実際の参照先が許可範囲内かを検証する。再起動後に信頼を復元できるのは、最後に承認したエクスプローラーの探索起点1件だけで、保存時と同じフォルダーであることを確認する。 |
| [外部画像のプライバシー](specs/external-image-privacy/requirements.md) | 外部 HTTPS 画像は既定で読み込み前に文書ごとに確認する。ブロックと常時許可も選べる。Mermaid 図内の画像にも適用する。 |
| [Shiki と KaTeX の読み込み](https://github.com/cocoabreak/hiranoa/pull/121) | 空起動時はアイドル中に Shiki 本体だけを先読みし、文書に必要な文法と選択中のテーマを描画時に準備する。KaTeX が無効な場合や本文中の `$` が2個未満の場合は数式の構文拡張を読み込まない。 |
| [MarkdownIt の再利用](../app/src/lib/markdown/engine.ts) | 適用するプラグインの組み合わせごとにパーサーを共有する。描画済み HTML はタブ復帰用に保存していない。 |
| [長文の高速描画](../app/src/lib/markdown/long-document.ts) | 本文が 65,536 UTF-16 コード単位以上で、許可した要素・属性だけを含む場合に使う。生 HTML、画像、フェンス付きコードブロックなどを含む場合は通常の描画とサニタイズを行う。 |

### 閲覧画面と配布

| 項目 | 現在の動作 |
| --- | --- |
| [設定画面](specs/settings-ui-restructure/requirements.md) | 「表示」「ファイル」「プライバシー」「レンダラー」の4カテゴリに分け、狭い画面ではナビゲーションを横に並べる。 |
| [キーボード操作](specs/keyboard-shortcuts/requirements.md)と[アクセシビリティ](specs/accessibility/requirements.md) | ファイル操作、タブ切り替え、パネルの開閉にショートカットを使える。設定とライトボックスではフォーカスを画面内に保ち、閉じると元の要素に戻す。検索件数の変化を読み上げ用に通知する。 |
| [操作位置の視認性向上](specs/focus-and-pane-visibility/requirements.md) | キーで選んだコピー・拡大ボタンを枠で囲む。分割中は操作側を上端線と背景色で示し、幅に応じて「操作中」を添える。選択タブの線は下端に移す。 |
| [閲覧位置の保持とナビゲーション履歴の統合](specs/reading-position-restoration/requirements.md) | 目次ジャンプとファイルの切り替えを、タイトルバーの「戻る・進む」、Alt+← / →、マウス、パレットから順にたどれる。履歴は各ペインで最大 50 件。分割・幅変更・解除時は段落の途中や図内の位置も保つ。 |
| [文書内検索とナビゲーション履歴の統合](specs/in-file-search-history/requirements.md) | 検索で別の箇所へ移動した後は「戻る」1 回で元の行へ戻れる。「進む」で検索先の続きを読み直し、以前の「進む」先もたどれる。 |
| [横長の表の独立スクロール](specs/wide-table-scroll/requirements.md) | 横幅が足りない表に「横スクロール」と左右の山形ボタンを表示する。表の右端まで読んでも次の段落は先頭から読め、表に戻ると直前の列が見える。 |
| [パネルの幅](specs/panel-resize/requirements.md) | 常時表示のサイドバーと目次はドラッグやキーボードで 160～480 px に調整でき、幅を保存する。境界のダブルクリックで既定幅に戻す。 |
| [本文のズーム](specs/content-zoom/requirements.md)と[画像・Mermaid の拡大](specs/image-zoom/requirements.md) | 本文の倍率は両ペインで共通（50～200%）で、ステータスバーでリセットできる。画像や図はライトボックスで拡大・移動できる。 |
| [コードのコピー](specs/code-copy/requirements.md)と[読了時間](specs/reading-stats/requirements.md) | 色付けしたコードブロックにコピーボタンを表示する。文字数または単語数と推定読了時間の計算からコードブロックや図を除く。 |
| [Windows のスモークテスト](specs/webview2-smoke-tests/requirements.md) | ローカルの Windows では WebView2 開発版の画面操作を検証する。CI では本番フロントエンドと Tauri アプリをビルドする。 |
| [Hiranoa への改名](specs/hiranoa-rename/requirements.md)と[アイコン](../app/src-tauri/icons/) | v0.3.0 で FeatherMD から改名し、日英 README に新規インストールの手順を掲載した。v0.5.0 ではアプリと配布用アイコンを「開いた本と朝日」に統一した。 |
