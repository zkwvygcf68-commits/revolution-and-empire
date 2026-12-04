# テストと監査

- `npm run build` はモジュールとデータから公開HTMLを生成し、埋め込みWorkerとクライアントを構文検査する。
- `npm test` はPhase 0〜9の回帰と統合テストを実行する。`npm run test:phase9` は観察先の独立性、委任権限、引き継ぎ、保存・復元の固有試験を実行する。
- `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` はヘッドレスChromiumでスマートフォンの縦・横画面、タブレット、PCを検証する。iOS・iPadOS・Androidの実機検証は別途記録する。
- `npm run audit:phase9 -- --ai historical --seed 1790 --out docs/audit/phase9-historical-1790.json` は公開HTMLのWorkerを1789〜1815年まで観戦モードで実行する。AIは `historical` と `adaptive`、AI運営モードは既定の `spectator` と `delegated` を指定できる。対照の無操作プレイヤーには `--control direct --nation fr` などを指定する。
- 長期監査は毎年、全国家の国庫、在庫、債務、人口、軍、領土、政府、技術、戦争を保存する。財政と在庫の保存式を検証し、終了時に時刻、スナップショットのSHA-256、バッチp95、最大セーブサイズを記録する。短期の能動的な命令試験、開始時に命令だけを実行する試験、27年の継続意思決定試験は実施条件を明記する。

将来の監査では海軍と陸軍の個別輸送台帳、国家移転、政体と人物の条件、複数難易度、継続戦略エージェント、主要リリース前の100試行規模を追加します。Phase 9で実際に実行した条件は [監査結果](audit/phase9.md) に記載します。
