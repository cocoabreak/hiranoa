# 変更に応じたアクセシビリティの確認方法

[基本方針](../accessibility.md#判断基準) · [全28項目の判断区分](policy-3c.md) · [Windows リリース QA](../releases/windows-accessibility-qa.md) · [3-D の試行記録](trial-20261222-3d.md)

**読者がどこから操作し、どこで続きを読めるか**を変更前後で比べる。該当する操作だけを選び、既存の仕様書・テスト・レビューを使う。28 項目の表は必要な検査を探すために使う。

## 変更から確認方法を選ぶ

| 変更 | 起点から結果まで見ること | 最初に参照する行 |
| --- | --- | --- |
| ボタン・メニュー・ダイアログ | キーで到達し、名前と枠から対象を識別して実行し、閉じた後に続きへ戻る。ポインターだけでも試す | [操作](#キーボードとポインター操作) 006・020〜022、[通知](#読み上げと聴覚) 007 |
| 検索・目次・タブ・分割 | 検索前と戻った後の一節、表示文書と操作中のペイン、現在の一致と件数を比べる | [検索と閲覧位置](#検索と閲覧位置)、002・020・024・026 |
| 配色・目印・動き | 普段のテーマと OS 設定を変えた場合の両方で、色を区別せずに現在位置を追えるか見る | [視覚](#視覚と色覚) 001〜003・011・012、[動き](#読みやすさと認知負荷) 008 |
| 表示設定・本文レイアウト | 値を変えて元に戻す。拡大や折り返しの後も同じ一節を読めるか、設定項目が欠けないか見る | 004・005・014〜017・020 |
| 表・図・数式 | 横移動や拡大の後に本文へ戻る。見出しとセルの関係、著者が付けた説明の伝わり方を見る | 004・006・020・021・025・027 |
| 内部処理・文書だけ | 表示、入力、読み上げ、通知、閲覧位置への間接的な影響もなければ、アクセシビリティの追加検査は省略できる | 例として依存更新で描画が変わる場合は該当する行を選び直す |

1. **設計時**　変更で守る操作と、失敗した場合の影響を受け入れ条件に書く。主要な操作と既存経路の維持を優先する。例えば 021 が推奨でも、タブをクリックだけで並べ替える経路の維持は原則必須。
2. **実装・検証時**　下表で検出できる退行を探す。規則や状態は Vitest、実際のフォーカスや配置は Windows の WebView2、OS との連携や発話は実機で確かめる。再現できる不具合は、原因を捉えられる既存テストに例を足す。
3. **レビュー時**　[設計・差分レビュー](../../.agents/skills/review-design-diff/SKILL.md#アクセシビリティの確認)で、受け入れ条件とテストが同じ操作を確かめているか照合する。未確認を成功に含めない。例外は[基本方針](../accessibility.md#判断基準)に従い、影響と代替手段を残す。
4. **リリース時**　差分と未確認事項から[実機で試す場面](../releases/windows-accessibility-qa.md)を選ぶ。検証済みの条件は版や環境を含めて参照し、再確認が必要な箇所を明示する。

## テストを実行する

以下は `app/` で実行する。個別テストのパスは下表のリンク先から `app/` を除いたものを指定する。

| 実行方法 | 確認できる範囲 |
| --- | --- |
| `npm run test -- src/lib/components/ResizeHandle.test.ts` | 変更に関係する Vitest の例。複数ファイルも指定できる |
| `npm run test` | フロントエンド全体。[既存 CI](../../.github/workflows/ci.yml) ではカバレッジ付きで実行 |
| `npm run e2e:smoke` | 対話可能な Windows 環境で実行する [WebView2 の操作テスト](../../app/e2e/smoke.mjs)。開発版を一時設定で起動する。下表の WebView2 各ファイルはこの実行に含まれる |

Windows の CI はビルドと本番用出力に開発用フックがないことを検査する。対話的な操作テストの結果は別に記録する。[開発規約](../../.kiro/steering/conventions.md)の通常の検査やレビュー条件は変わらない。

### 検索と閲覧位置

[セッション復元](../../.kiro/specs/session-reading-position/tasks.md)では、図を表示してから後続の見出しや段落まで移動する。[WebView2 の F5 検査](../../app/e2e/smoke.mjs)に加え、終了して「復元する」を選び、同じ見出しや文字を含む行が左右それぞれで見えるか、F6 と PageDown で読めるかを確認する。スクロール量が同じでも図や折り返しの差で位置は変わり得る。

ID がない操作にも設計原則を適用する。[文書内検索と履歴](../../.kiro/specs/in-file-search-history/requirements.md)の場合、[Vitest の検索操作](../../app/src/lib/actions/reading-view.test.ts)で複数候補をたどった場合と起点に戻って終えた場合を比べ、[WebView2 の履歴](../../app/e2e/reading-position.mjs)で実際の上端位置を確認する。内蔵サンプルは履歴対象外。ダークテーマの拡大操作バーも専用 ID がないため、[配色のテスト](../../app/e2e/color-visibility.mjs)と図を閉じた後の復帰を組み合わせる。

## 全28項目とテストの対応

[3-B 時点での対応状況](status-20261222-3b.md)に沿って、変更時に使える自動検査と、その結果からは判断できない点を示す。「関連」は周辺の動作だけが検査されるもの。「なし」はその機能や条件に対する直接の自動検査がないもの。将来候補の採否と追加確認の優先順は[対応表](policy-3c.md)と[残課題](status-20261222-3b.md#残る課題と確認順)を参照する。

### 視覚と色覚

| ID | 項目 | 自動テストで確認する範囲 | 実機・利用者に残る確認 |
| --- | --- | --- | --- |
| A11Y-001 | Windows コントラストテーマ | WebView2 [配色](../../app/e2e/color-visibility.mjs)・[列見出し](../../app/e2e/table-headers.mjs)で強制配色を模擬し、目印・罫線・枠を検査 | 実際のコントラストテーマで操作部と無効状態を見分けられるか |
| A11Y-002 | 色以外の手掛かり | Vitest [検索欄](../../app/src/lib/components/SearchBar.svelte.test.ts)で現在の一致を識別。WebView2 [フォーカス](../../app/e2e/focus-visibility.mjs)でペイン、[配色](../../app/e2e/color-visibility.mjs)で目印を確認 | 通常配色で注釈・リンク・検索が重なっても区別できるか |
| A11Y-003 | 通常配色の明暗差 | WebView2 [配色](../../app/e2e/color-visibility.mjs)で行番号、図の矢印、拡大操作バー、[本文復帰](../../app/e2e/document-focus.mjs)で「本文の読みやすさ」の枠と背景の明暗差を計測 | 未測定の文字・背景や実画面での視認性 |
| A11Y-004 | 本文の文字拡大 | WebView2 [閲覧位置](../../app/e2e/reading-position.mjs)で本文 200% 時の行位置、[横長の表](../../app/e2e/wide-table-scroll.mjs)で分割時の段落を検査 | 別の書体・表示倍率と併用したときの欠け |
| A11Y-005 | UI 全体の拡大 | WebView2 [長い名前](../../app/e2e/file-name.mjs)で幅変更時の省略と全文表示。[横長の表](../../app/e2e/wide-table-scroll.mjs)は狭幅と本文拡大を組み合わせる | Windows のテキストサイズと表示倍率の併用は[実設定で確認](../../.kiro/specs/long-file-name-accessibility/tasks.md) |
| A11Y-011 | 色覚に配慮した配色 | 関連のみ。WebView2 [配色](../../app/e2e/color-visibility.mjs)は目印の形と色を検査 | 色を区別しにくい状況で引用を探し出せるか |
| A11Y-012 | コードの高コントラストテーマ | Vitest [設定](../../app/src/lib/components/SettingsPanel.svelte.test.ts)で日英の選択・保存。WebView2 [配色](../../app/e2e/color-visibility.mjs)で構文色と背景を比較 | 普段の配色との読み比べ。全言語・全コードの保証はしない |
| A11Y-013 | アプリ独自のカラーフィルター | なし。OS の機能を優先 | フィルターと色以外の手掛かりを併用しても残る問題 |

### 読みやすさと認知負荷

| ID | 項目 | 自動テストで確認する範囲 | 実機・利用者に残る確認 |
| --- | --- | --- | --- |
| A11Y-008 | 動きの軽減 | 関連のみ。WebView2 [閲覧位置](../../app/e2e/reading-position.mjs)は移動後の位置を確認 | OS のアニメーション効果をオフにして移動中と停止後を観察 |
| A11Y-009 | 読書集中モード | なし。集中モードは将来候補 | パネルの個別開閉で解決できない場面を確認 |
| A11Y-014 | 行間 | Vitest [設定](../../app/src/lib/components/SettingsPanel.svelte.test.ts)で行間の選択とリセット。WebView2 [閲覧位置](../../app/e2e/reading-position.mjs)で行の高さと位置を測定 | 長文での行の読み飛ばしや疲労 |
| A11Y-015 | 本文の横幅 | WebView2 [閲覧位置](../../app/e2e/reading-position.mjs)で幅の上限と上端の文字、[横長の表](../../app/e2e/wide-table-scroll.mjs)で表の横移動後の本文左端を検査 | 行末から次の行へ移りやすいか |
| A11Y-016 | フォント変更 | Vitest [ローカルフォント](../../app/src/lib/local-fonts/local-fonts.svelte.test.ts)で本文とコードへの適用・読み込み失敗を検査 | 実際に使う書体での日本語や記号の欠け |
| A11Y-017 | 文字間隔 | Vitest [読書設定](../../app/src/lib/settings-store.reading-layout.test.ts)で全 27 通りの保存・復元。WebView2 [閲覧位置](../../app/e2e/reading-position.mjs)で字間と数式・コードへの影響 | 読みやすさと折り返し量のバランス |
| A11Y-018 | リーディングルーラー | なし。行を示す帯は将来候補 | 行間や幅を調整しても行を見失うか |
| A11Y-019 | セピアなどの配色 | なし。セピアなどは将来候補 | 明暗を選んでもまぶしさが残るか |

### キーボードとポインター操作

| ID | 項目 | 自動テストで確認する範囲 | 実機・利用者に残る確認 |
| --- | --- | --- | --- |
| A11Y-006 | キーボードのみでの操作 | Vitest [リサイズ境界](../../app/src/lib/components/ResizeHandle.test.ts)でキー入力と確定値。WebView2 [ツリー](../../app/e2e/explorer-tree.mjs)・[本文復帰](../../app/e2e/document-focus.mjs)・[図・目次・通知](../../app/e2e/accessible-reading.mjs)で各経路 | OS のフォルダー選択から検索・図・本文復帰までの一連のキー操作 |
| A11Y-020 | フォーカスの視認性 | Vitest [ダイアログ](../../app/src/lib/actions/focus-trap.test.ts)で循環と復帰。WebView2 [フォーカス](../../app/e2e/focus-visibility.mjs)で枠、[本文復帰](../../app/e2e/document-focus.mjs)で正逆の Tab 移動と折りたたみ後の設定見出しの枠、本文復帰を検査 | 拡大時にも現在の枠を見失わず、逆方向にも操作できるか |
| A11Y-021 | ドラッグの代替操作 | WebView2 [タブ順](../../app/e2e/tab-reorder.mjs)・[図](../../app/e2e/accessible-reading.mjs)・[パネル幅](../../app/e2e/panel-width.mjs)・[分割位置](../../app/e2e/split-position.mjs)でキーとクリックを別々に操作。Vitest [リサイズ境界](../../app/src/lib/components/ResizeHandle.test.ts)でキー調整 | クリックだけで望む幅まで調整でき、上限から引き返したり既定幅・等分に戻したりできるか |
| A11Y-022 | ボタンの操作領域 | WebView2 [タブ名とピンの余白](../../app/e2e/tab-action-targets.mjs)・[分割時の閉じる操作](../../app/e2e/split-tab-close.mjs)で入力先を確認。[図](../../app/e2e/accessible-reading.mjs)で狭幅の配置、[横長の表](../../app/e2e/wide-table-scroll.mjs)でクリック位置を確認 | 普段の機器で倍率表示の両脇、タブ名・ピン・閉じるを押し分けられるか。狙い直しと隣の操作を分けて記録する |
| A11Y-023 | ショートカットの変更 | 関連のみ。WebView2 [タブ順](../../app/e2e/tab-reorder.mjs)で固定キーとパレットを操作。割り当て変更は将来候補 | 補助機器との競合や同時押しの負担 |
| A11Y-024 | 本文へ直接移動 | Vitest [本文操作](../../app/src/lib/actions/reading-view.test.ts)と WebView2 [本文復帰](../../app/e2e/document-focus.mjs)で F6・パレットと入力・設定中の抑止を確認。[目次移動中の F6 と拡大](../../app/e2e/accessible-reading.mjs)で見出し・履歴・初回のページ送りを確認 | [移動中と到着後に倍率を変えた場合](status-20261231-4e-final.md#完了条件との照合)を比較する。移動後に枠が見え、実際の読み上げの再開位置と画面の位置が合うか |

### 読み上げと聴覚

| ID | 項目 | 自動テストで確認する範囲 | 実機・利用者に残る確認 |
| --- | --- | --- | --- |
| A11Y-007 | スクリーンリーダー | Vitest [リサイズ境界](../../app/src/lib/components/ResizeHandle.test.ts)で名前・向き・値。WebView2 [図・目次・通知](../../app/e2e/accessible-reading.mjs)で言語・状態、[ツリー](../../app/e2e/explorer-tree.mjs)で開閉属性 | ナレーターや NVDA の実発話を言語・製品別に確認 |
| A11Y-010 | 内蔵の本文読み上げ | なし。内蔵読み上げは将来候補 | 支援技術を使っても速度や再開位置の調整に困るか |
| A11Y-025 | 文書構造の読み上げ | WebView2 [図・目次・通知](../../app/e2e/accessible-reading.mjs)で目次から見出しへ移動。[列見出し](../../app/e2e/table-headers.mjs)で追従前後のアクセシビリティツリーを比較 | 横移動後も発話から列名と値を対応付けられるか |
| A11Y-026 | 状態変化の通知 | Vitest [検索欄](../../app/src/lib/components/SearchBar.svelte.test.ts)・[タブバー](../../app/src/lib/components/TabBar.svelte.test.ts)で件数・位置の通知と重複抑制。WebView2 [図・目次・通知](../../app/e2e/accessible-reading.mjs)で日英の文言 | 実際の音声で連続入力や言語変更時の重複・欠落を聞く |
| A11Y-027 | 画像・図・数式の代替情報 | Vitest [MathML の保持](../../app/src/lib/markdown/sanitize.test.ts)、WebView2 [図・目次・通知](../../app/e2e/accessible-reading.mjs)で図の題と説明への参照、[数式の描画](../../app/e2e/smoke.mjs)で分数・平方根 | 図の分岐や数式の指数が伝わるか。著者の説明の有無も記録 |
| A11Y-028 | 音を聞かずに分かる通知 | Vitest [更新状態](../../app/src/lib/stores/update-check.svelte.test.ts)、WebView2 [更新通知](../../app/e2e/smoke.mjs)でバージョンの画面表示を検査 | 音なしで重要な通知と次に取る操作が分かるか |
