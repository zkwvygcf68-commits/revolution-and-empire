# テストと監査

- `npm run build` はモジュールとデータから公開HTMLを生成し、埋め込みWorkerとクライアントを構文検査する。
- `npm test` はPhase 0〜9の回帰と統合テストを実行する。`npm run test:phase9` は観察先の独立性、委任権限、引き継ぎ、保存・復元の固有試験を実行する。
- `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` はヘッドレスChromiumでスマートフォンの縦・横画面、タブレット、PCを検証する。iOS・iPadOS・Androidの実機検証は別途記録する。
- `npm run audit:phase9 -- --ai historical --seed 1790 --out docs/audit/phase9-historical-1790.json` は公開HTMLのWorkerを1789〜1815年まで観戦モードで実行する。AIは `historical` と `adaptive`、AI運営モードは既定の `spectator` と `delegated` を指定できる。対照の無操作プレイヤーには `--control direct --nation fr` などを指定する。
- 長期監査は毎年、全国家の国庫、在庫、債務、人口、軍、領土、政府、技術、戦争を保存する。財政と在庫の保存式を検証し、終了時に時刻、スナップショットのSHA-256、バッチp95、最大セーブサイズを記録する。短期の能動的な命令試験、開始時に命令だけを実行する試験、27年の継続意思決定試験は実施条件を明記する。

将来の監査では海軍と陸軍の個別輸送台帳、国家移転、政体と人物の条件、複数難易度、継続戦略エージェント、主要リリース前の100試行規模を追加します。Phase 9で実際に実行した条件は [監査結果](audit/phase9.md) に記載します。

## Phase 10

- `npm run test:phase10` は財政台帳、支払い停止・再建、貸し手との資金移動、予算の副作用、紙幣・財産、引受権限、保存再開を検証します。
- `node tests/phase10/opening.mjs docs/audit/phase10-opening.json` は2つのAIと2つのシードで開始90日の国庫、債務、食料・政府を記録します。
- `npm run audit:phase10 -- --ai historical --seed 1790 --out /tmp/phase10-historical-1790.json` は既存の公開Worker実行基盤を使って全27年を検証します。v15では未払いの繰り越しと外国の債権元本も年度末に照合します。
- `git show c2a989c:index.html > /tmp/phase9-public.html` と `node tests/phase10/migrate.mjs /tmp/phase9-public.html` で、旧公開物が作ったv14セーブを実際に再開します。

## Phase 11

- `npm run test:phase11` は宣戦目的、継戦・白紙講和・目的に沿う割譲、合同会議での戦争の分離、政体・通商・軍備条項とセーブを検証します。旧公開ビルドからの移行は `git show 10d3c3a:index.html > /tmp/phase10-public.html` の後、`PHASE10_ARTIFACT=/tmp/phase10-public.html node tests/phase11.test.mjs` で確認できます。
- `npm run audit:phase11 -- --ai historical --seed 1790 --out /tmp/phase11-historical-1790.json` は公開Workerを全期間動かし、従来の年度別記録に加え、全講和条約、白紙講和、宣戦側の目的達成、恒久的な所有権の移動を集計します。軍事占領は毎年の占領数に含め、割譲・解放とは区別します。

## Phase 12

- `PHASE11_ARTIFACT=/tmp/phase11-public.html node tests/phase12.test.mjs`。旧公開版との対照、軍功の帰属、政変の成立・失効、政治運動、内戦の合意、第三国AI、観戦の決定性を検証します。旧公開版のHTMLは `git show 50b52a8:index.html > /tmp/phase11-public.html` で取得します。
- `npm run audit:phase12 -- --ai historical --seed 1790 --out /tmp/phase12-historical-1790.json`。既存の長期監査に軍歴、内戦の開始・終局、軍事政変の条件検証を加えました。
- `node tests/phase12/opening.mjs /tmp/phase12-direct-opening.json`。9か国を両AIモードで90日間、通常プレイとして起動します。
