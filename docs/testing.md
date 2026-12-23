# テストと監査

- `npm run build` はモジュールとデータから公開HTMLを生成し、埋め込みWorkerとクライアントを構文検査する。
- `npm test` はPhase 0〜15の回帰と統合テストを実行する。`npm run test:phase9` は観察先の独立性、委任権限、引き継ぎ、保存・復元の固有試験を実行する。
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

## Phase 13

- `git show 0c129f1:index.html > /tmp/phase12-public.html` で旧公開HTMLを取得し、`PHASE12_ARTIFACT=/tmp/phase12-public.html npm run test:phase13` を実行します。国別戦略と年間計画、観察切替と保存再開、危機時の切替、未登録の対立、食料援助の決済、実行不能な命令の再評価とv17セーブの移行を検証します。
- `npm run audit:phase13 -- --ai historical --seed 1790 --out /tmp/phase13-historical-1790.json` で1789〜1815年の公開Workerを実行します。両AIモードと2シードで比較し、従来の年次集計に国家戦略・政策・危機・穀物援助・植民地政策を追加します。観戦先を変えた場合と固定した場合の長期照合には `--fixed-observer` を使います。
- `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` で、観戦中に国を切り替えて各国の年間計画を表示できることを縦画面で確認します。

## Phase 14

- `git show b4bffdd:index.html > /tmp/phase13-public.html` と `PHASE13_ARTIFACT=/tmp/phase13-public.html npm run test:phase14` で、共同作戦の事前評価と結果、補給断絶、復員・召集の保存則、海上輸送、戦域配属、旧公開版からの再開を検証します。
- `npm run audit:phase14 -- --ai historical --seed 1790 --out /tmp/phase14-historical-1790.json`。戦域、予備隊・予備役、動員、作戦の件数、損耗原因を年次で保存します。アクティブな操作国がある対照は `--control direct --nation fr` を指定します。
- `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` では「軍編成」から作戦を見積もり、命令を出すまでをスマートフォン縦画面で検証します。

## Phase 15

- `git show 9b418ae:index.html > /tmp/phase14-public.html` と `PHASE14_ARTIFACT=/tmp/phase14-public.html npm run test:phase15` で、新国家の人口・備蓄・公債、統合時の軍・艦隊の移管、占領と所有、革命の独立、国家の引き継ぎとv19セーブを検証します。
- `npm run audit:phase15 -- --ai historical --seed 1790 --out /tmp/phase15-historical-1790.json` を両モード・両シードで実行します。`--control delegated --found-province lyon` を加えると、リヨンで国家を設立してから全期間を委任できます。再編履歴と、国家が消滅した際に軍や政府を継続しないことを確認します。
- `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` では「外交」の国家再編から新国家の成立、観戦画面の切り替えを縦画面で検証します。


## Phase 16 人物と継承

`npm run test:phase16` は公開用Workerの命令経路で、任免、王位係争、外国の承認、婚姻、会戦と昇進、提督、観察・再開の決定性、v20移行、無効な保存の拒否を検証します。実際の旧公開HTMLを使うときは `PHASE15_ARTIFACT=/path/to/phase15/index.html` を指定します。ブラウザ試験では縦画面で「国家方針 → 人物・イベント」を開き、王位継承と名簿を読み、人事命令を確定します。

`npm run audit:phase16 -- --ai historical --seed 1790 --nation fr --out /tmp/re-phase16.json` は同じWorkerで1789〜1815年を進め、毎年の国別財政・人口・技術と人物・国家の状態を記録します。各年に死亡・失脚した人物の指揮権、解体国の人事、双方向の婚姻の一致を検証します。観戦の対照試験は同じseedで観察先を固定する試行と変更する試行の終了セーブを比較します。

`node tests/phase16/opening.mjs --seed 1790 --out /tmp/phase16-opening.json` は9か国×両AIモードの通常プレイを開始90日間進め、人物状態のセーブ再開と観察先変更を検証します。[Phase 16監査](audit/phase16.md)

## Phase 17 技術・普及

`PHASE16_ARTIFACT=/path/to/phase16/index.html npm run test:phase17` を使うと、公開用Workerの研究完了、地域への導入と調達、財政・物資決済、通商伝播、占領、部分委任、保存・観察の一致、v21移行を確認できます。ブラウザでは縦画面で導入費を確認し、計画の開始と停止を試験します。

`npm run audit:phase17 -- --ai historical --seed 1790 --nation fr --out /tmp/phase17.json` は、1789〜1815年の世界を進めて、研究日時、伝播元、研究・普及費、各地域の導入率を毎年集計します。`--control direct` は無操作プレイヤーの比較、`--fixed-observer` は観察先変更の対照です。

`node tests/phase17/opening.mjs --out /tmp/phase17-opening.json` は同じ初等教育を選んだ9か国×両AIモードを最初の月次更新まで進め、研究点と保存再開を比較します。[監査結果と生データ](audit/phase17.md)

## Phase 18 国家固有の進路

`PHASE17_ARTIFACT=/path/to/phase17/index.html npm run test:phase18` で主要9か国の両進路、条件が変わった後の拒否、通商決済、国家統合、政権交代、部分委任、v22公開セーブの移行を検証します。ブラウザではスマートフォン縦画面で「国家方針」から進路を開き、歴史決定、採択済みの表示まで操作します。

`npm run audit:phase18 -- --ai historical --seed 1790 --nation fr --out /tmp/phase18.json` で従来の年次監査に進路の選択と政策の記録を追加します。`--fixed-observer` は観察先固定、`--control direct` は選択国を無操作のまま進める対照です。[結果と生データ](audit/phase18.md)

## Phase 19 地図と海外行政

`PHASE18_ARTIFACT=/path/to/phase18/index.html npm run test:phase19` は435州の実行時接続、初期の人口・軍の保存、喜望峰航路、送金と封鎖、自治領の政治・食料・独立、v23公開版の再開を確認します。Chromiumでは縦画面で新地域に切り替え、地名を検索して現地市場の政策を変更します。

`node tests/phase19/opening.mjs --out /tmp/phase19-opening.json` で両AIの開始90日を旧地図と拡張地図で比較します。`npm run audit:phase19 -- --ai historical --seed 1790 --nation fr --out /tmp/phase19.json` は新しい地図で全期間を進め、通常の年次項目に現地の食料収支、送金、領土数を記録します。旧地図を明示する場合は `--atlas classic` を付けます。[試験環境、結果、生データ](audit/phase19.md)

## Phase 20 世界統計、年表、政策、終局

`PHASE19_ARTIFACT=/path/to/phase19/index.html npm run test:phase20` は公開Workerの情報範囲、外交調査、年表の抽出、政策の支出と輸入決済、年次資料、終局評価、v24の実セーブ復帰を検証します。Chromiumでは世界統計と年表、政策の適用、終局の振り返りを縦画面で操作します。

`npm run audit:phase20 -- --ai adaptive --seed 1790 --nation pt --out /tmp/end.json` は従来の長期監査に終局評価を追加します。`--control direct --cabinet-agent markets` は30日ごとに食料と財政を確認し、輸入、救済・工事、徴税制度を実際の政策命令で切り替える対照です。`--cabinet-agent military` では軍と外交の配分を評価します。[結果と生データ](audit/phase20.md)

## Phase 21 財政・人口・内戦の対照

`PHASE20_ARTIFACT=/path/to/phase20/index.html npm run test:phase21` は長引く不満と新たな悪化、少量穀物の実決済、暦年の加算と再開、満期前償還、v25の公開セーブを検証します。`npm run audit:phase21` は既存の監査に各年の経済決済結果を加えます。[改修前後の記録](audit/phase21.md)

## Phase 22 宣戦目的・戦域・合意の対照

`PHASE21_ARTIFACT=/path/to/phase21/index.html npm run test:phase22` で、不可侵・通商・共同防衛、地上の経路、戦果から条約への移行と人口の整合、停戦後の再戦、公開v26セーブの移行を検証します。`npm run audit:phase22` で既存の国別年次集計・戦争目的・講和条項を収集し、Phase 21を同条件の対照に使います。[計測と再実行条件](audit/phase22.md)

## Phase 27

`npm run audio:verify` で各MP3のハッシュ、再生時間、形式、権利資料の記載を照合します。`PHASE26_ARTIFACT=/path/to/phase26.html PHASE27_ARTIFACT=/path/to/phase27.html npm run test:phase27` で当時の両Workerのハッシュを比較します。現行版でも別途、同一シード・同一命令を音声設定の異なる状態で実行します。Chromiumでは音源取得と実際の再生、設定の復元、MP3が欠落した場合の切り替えを試験します。

## Phase 28

`PHASE27_ARTIFACT=/path/to/phase27.html PHASE28_ARTIFACT=/path/to/phase28.html npm run test:phase28` は当時の両Workerに同じ命令を送り、各応答とセーブを比較します。現行の補給の検証では経路が同点のケース、暫定経路が短縮されるケース、占領と補給拠点の変化を確認します。

```sh
npm run audit:phase28 -- --mode opening --count 100 --baseline /path/to/phase27.html --work /path/to/cache --out /path/to/opening.json
npm run audit:phase28 -- --mode agents --baseline /path/to/phase27.html --work /path/to/cache --out /path/to/agents.json
npm run audit:phase28 -- --mode idle --candidate-only --work /path/to/cache --out /path/to/idle.json
npm run audit:phase28 -- --mode campaign --baseline /path/to/phase27.html --work /path/to/cache --out /path/to/campaigns.json
```

`opening` は435州で最低30日進めます。観戦、完全・部分委任、無操作の直接操作、史実AI・情勢AI、主要9か国、3難易度を組み合わせます。`agents` は直接操作のテストエージェントが初日と約30日ごとに判断します。既定で約180日を進め、`idle` の対応する試行と介入の影響を比較します。`campaign` は1815年末まで進めます。期間、開始シード、同時実行数は `--hours`、`--start`、`--jobs` で指定できます。`--candidate-only` は単独計測を行います。完走した個別ファイルは、同じ試験コードと条件で再開する場合に再利用できます。

`npm run test:browser` では従来の縦画面・横画面・タッチ操作に加え、ChromiumにCPU 4倍のスロットリングを掛けた端末サイズで、非表示タブの地図描画、通信断での進行、バックグラウンド移行による一時停止、自動セーブの再開を確認します。JavaScriptヒープとCanvasの画素数を記録します。[Phase 28の監査](audit/phase28.md)

## Phase 29

`PHASE28_ARTIFACT=/path/to/phase28.html npm run test:phase29` で旧版の実Workerが作成したv29セーブからの復帰、政体と国名・旗、割譲と占領の地図ラベル、官報の優先順、工事の会計・停止と再開、戦時の早期任命を確認する。旧版HTMLは `git show 1c3cd30:index.html > /tmp/phase28.html` で取得できる。

`CHROMIUM_EXECUTABLE=/usr/bin/chromium node --test-name-pattern=phase29 tests/browser.test.mjs` は390×844の縦画面で官報と植民地の建設管理を操作する。全期間は `node tests/phase9/simulate.mjs --ai historical --seed 1790 --control spectator --metrics --out /tmp/phase29-1790.json` で進める。両AI・難易度・介入条件は[監査記録](audit/phase29.md)を参照。

Phase 29の初回全期間試験では表示の仕上げと輸送運賃の再調整前のWorkerを使った。公開HTMLから同じ試験Workerを再現する場合は次のコマンドを実行する。

```sh
audit_work=$(mktemp -d)
node --input-type=module -e 'import { loadArtifact } from "./tests/support/worker-harness.mjs"; process.stdout.write((await loadArtifact()).source)' > "$audit_work/release-worker.js"
patch -s -R "$audit_work/release-worker.js" -o "$audit_work/campaign-worker.js" < docs/audit/phase29-campaign-worker.diff
node --input-type=module -e 'import { readFileSync } from "node:fs"; console.log("const workerCode = " + JSON.stringify(readFileSync(process.argv[1], "utf8")) + ";")' "$audit_work/campaign-worker.js" > "$audit_work/campaign.html"
sha256sum "$audit_work/campaign-worker.js"
node tests/phase9/simulate.mjs --artifact "$audit_work/campaign.html" --ai historical --seed 1790 --control spectator --metrics --out "$audit_work/historical.json"
```

試験WorkerのSHA-256は `010408191d23d579899d855e7a6696f6c5ca3c96fe131f66552b3a7a25a85732`。差分は試験版を公開版から再現するための記録。[Workerの差分](audit/phase29-campaign-worker.diff)

## Phase 30 歴史画・肖像画とニュース

`npm run build` でマニフェストを公開HTMLへ取り込む。`npm run art:verify` はPython 3とPillowを使い、利用条件、配信ファイルの登録漏れ、画像形式・寸法、ハッシュをオフラインで検証する。画像の再作成は `python3 src/scripts/prepare-art.py --rebuild tennis-court`。取得元のハッシュが保存済みのものと異なる場合は再作成を中止する。

```sh
git show 0854686:index.html > /tmp/phase29.html
PHASE29_ARTIFACT=/tmp/phase29.html npm run test:phase30
PHASE29_ARTIFACT=/tmp/phase29.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
```

Chromiumの390×844タッチ画面では、官報を開いてからWebPが読まれること、出典リンク、世界ニュースの記事の公開範囲、分類、既読状態、セーブ復帰、画像の読み込み失敗を検証する。全期間は既存のシミュレーターを使う。以下の各試行で435州と年次データを取得する。

```sh
node tests/phase9/simulate.mjs --ai historical --seed 1790 --control spectator --metrics --out /tmp/phase30-historical-1790.json
node tests/phase9/simulate.mjs --ai adaptive --seed 1791 --control spectator --metrics --out /tmp/phase30-adaptive-1791.json
node tests/phase9/simulate.mjs --ai adaptive --seed 1792 --nation pl --control direct --difficulty assisted --strategy-agent reform --metrics --out /tmp/phase30-reform-1792.json
node tests/phase9/simulate.mjs --ai historical --seed 1793 --nation gb --control direct --difficulty veteran --strategy-agent maritime --metrics --out /tmp/phase30-maritime-1793.json
node tests/phase28/matrix.mjs --mode opening --candidate index.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 30000 --work /tmp/phase30-opening --out /tmp/phase30-opening.json
```

同一シードの観戦対照では、Phase 29の保存済み結果と `years`、`people`、`settlements`、`metrics`、`outcome`、`assessment`、`assessments`、`statehood`、`installations` を比較する。年表に加えた記事と任意の人物メタデータはセーブ全体のハッシュに反映される。[結果と制約](audit/phase30.md)

## Phase 31 国家形成と連合

```sh
git show 3c7fff1:index.html > /tmp/phase30.html
npm run build
PHASE30_ARTIFACT=/tmp/phase30.html npm run test:phase31
PHASE30_ARTIFACT=/tmp/phase30.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
node tests/phase31/iberia.mjs --out /tmp/phase31-iberia-1790.json
```

国家形成の試験は同意、正統性、第三国の承認、中核州の支配を確認し、同じ命令を送っても二重実行されないことを検証する。連邦の防衛協定と通行権、加盟国の離脱、同君連合の共同の国家元首、統合による台帳・艦隊・軍・債務・工事・外交の継承、講和条約を根拠にした国家形成、勢力圏条項、旧版の実セーブを試す。Chromiumの390×844画面では「外交 → 国家形成・連合協定」からイベリア連合を締結し、保存・再開・離脱まで操作する。

```sh
node tests/phase9/simulate.mjs --ai historical --seed 1790 --control spectator --metrics --out /tmp/phase31-historical-1790.json
node tests/phase9/simulate.mjs --ai adaptive --seed 1791 --control spectator --metrics --out /tmp/phase31-adaptive-1791.json
node tests/phase9/simulate.mjs --ai adaptive --seed 1792 --nation pl --control direct --difficulty assisted --strategy-agent reform --metrics --out /tmp/phase31-reform-1792.json
node tests/phase9/simulate.mjs --ai historical --seed 1793 --nation gb --control direct --difficulty veteran --strategy-agent maritime --metrics --out /tmp/phase31-maritime-1793.json
node tests/phase28/matrix.mjs --mode opening --candidate index.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 31000 --work /tmp/phase31-opening --out /tmp/phase31-opening.json
```

公開試験は生成したHTMLを固定して実行する。観戦と継続政策介入はPhase 30の同一条件と比較する。[結果と制約](audit/phase31.md)

## Phase 32 英国議会・帝国議会・世襲領

```sh
git show 65cce25:index.html > /tmp/phase31.html
npm run build
PHASE31_ARTIFACT=/tmp/phase31.html npm run test:phase32
PHASE31_ARTIFACT=/tmp/phase31.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
```

新しい個別・統合試験は英国議会の両院と裁可、軍事歳出と借入の枠、総選挙、アイルランド合同、海外送金と補助金の現金移転を検証する。帝国は選出、各会の議決、非同盟国間の防衛参戦と負担金を検証する。地方議会は二地域での自治・徴税の違い、世襲帝冠の前提、財政と旧セーブの復元を確認する。Chromiumの390×844のタッチ画面で「政治 → 固有の統治制度と議会」から議決を操作する。

```sh
cp index.html /tmp/phase32.html
node tests/phase9/simulate.mjs --artifact /tmp/phase32.html --ai historical --seed 1790 --control spectator --metrics --out /tmp/phase32-historical-1790.json
node tests/phase9/simulate.mjs --artifact /tmp/phase32.html --ai adaptive --seed 1791 --control spectator --metrics --out /tmp/phase32-adaptive-1791.json
node tests/phase9/simulate.mjs --artifact /tmp/phase32.html --ai adaptive --seed 1792 --nation at --control direct --difficulty assisted --strategy-agent reform --metrics --out /tmp/phase32-austrian-1792.json
node tests/phase9/simulate.mjs --artifact /tmp/phase32.html --ai historical --seed 1793 --nation gb --control direct --difficulty veteran --strategy-agent maritime --metrics --out /tmp/phase32-british-1793.json
node tests/phase28/matrix.mjs --mode opening --candidate /tmp/phase32.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 32000 --work /tmp/phase32-opening --out /tmp/phase32-opening.json
node tests/phase9/simulate.mjs --artifact /tmp/phase32.html --ai historical --seed 1790 --control spectator --hours 52584 --metrics --out /tmp/phase32-councils-1790.json
```

評価中は公開ビルドを固定し、同じシード・AI・難易度・操作国の結果を比較する。制度の追跡試験では、年次の議会状態と年表の議決を保存する。[Phase 32監査](audit/phase32.md)

## Phase 33 法律の審議・施行

```sh
git show 501ef55:index.html > /tmp/phase32.html
npm run build
PHASE32_ARTIFACT=/tmp/phase32.html npm run test:phase33
PHASE32_ARTIFACT=/tmp/phase32.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
```

英国で付議費を支払い、審議中にセーブして、議決・施行準備・税収の対応を再生する。廃止・撤回・政体交代・議会解散・停止と再開、植民地と兵舎への効果、観戦国の切り替えも確認する。Chromiumの縦画面では「政治 → 内閣と制度改革 → 法律の審議と施行」で分野と現行法を確認し、付議と撤回を操作する。

```sh
cp index.html /tmp/phase33.html
node tests/phase33/eligibility.mjs /tmp/phase33.html /tmp/phase33-eligibility.json
node tests/phase9/simulate.mjs --artifact /tmp/phase33.html --ai historical --seed 1790 --control spectator --metrics --out /tmp/phase33-historical-1790.json
node tests/phase9/simulate.mjs --artifact /tmp/phase33.html --ai adaptive --seed 1791 --control spectator --metrics --out /tmp/phase33-adaptive-1791.json
node tests/phase9/simulate.mjs --artifact /tmp/phase33.html --ai adaptive --seed 1792 --nation at --control direct --difficulty assisted --strategy-agent reform --metrics --out /tmp/phase33-austrian-1792.json
node tests/phase9/simulate.mjs --artifact /tmp/phase33.html --ai historical --seed 1793 --nation gb --control direct --difficulty veteran --strategy-agent maritime --metrics --out /tmp/phase33-british-1793.json
node tests/phase28/matrix.mjs --mode opening --candidate /tmp/phase33.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 33000 --work /tmp/phase33-opening --out /tmp/phase33-opening.json
```

監査用の年次資料に、各国の現行法と議事・直近の法案記録、世界年表の法律イベントを保存する。[Phase 33監査](audit/phase33.md)

## Phase 34 国家方針の拡張

```sh
git show abb4bc6:index.html > /tmp/phase33.html
npm run build
PHASE33_ARTIFACT=/tmp/phase33.html npm run test:phase34
PHASE33_ARTIFACT=/tmp/phase33.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
```

施設・制度の識別子、前提と相互排他、法の施行と工事の完成、研究と普及、政治の委任権限、観戦時の読み取り、旧セーブと新方針の進捗を検証する。国家統合は所有者変更をWorkerの地図更新でも照合する。Chromiumの390×844で分野、検索、拡大・縮小、採択と停止を操作する。

```sh
cp index.html /tmp/phase34.html
node tests/phase34/eligibility.mjs /tmp/phase34.html /tmp/phase34-eligibility.json
node tests/phase28/matrix.mjs --mode opening --candidate /tmp/phase34.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 34000 --work /tmp/phase34-opening --out /tmp/phase34-opening.json
node tests/phase9/simulate.mjs --artifact /tmp/phase34.html --ai historical --seed 1790 --control spectator --metrics --out /tmp/phase34-historical-1790.json
node tests/phase9/simulate.mjs --artifact /tmp/phase34.html --ai adaptive --seed 1791 --control spectator --metrics --out /tmp/phase34-adaptive-1791.json
node tests/phase9/simulate.mjs --artifact /tmp/phase34.html --ai adaptive --seed 1792 --nation at --control direct --difficulty assisted --strategy-agent reform --metrics --out /tmp/phase34-austrian-1792.json
node tests/phase9/simulate.mjs --artifact /tmp/phase34.html --ai historical --seed 1793 --nation gb --control direct --difficulty veteran --strategy-agent maritime --metrics --out /tmp/phase34-british-1793.json
```

同じシード、AI、難易度、観戦・操作条件のPhase 33と比較する。方針の完了と年次データは公開版のWorkerから採取する。[Phase 34監査](audit/phase34.md)

## Phase 35 国別評議会と国家方針

```sh
git show 1c17d5a:index.html > /tmp/phase34.html
npm run build
PHASE34_ARTIFACT=/tmp/phase34.html npm run test:phase35
PHASE34_ARTIFACT=/tmp/phase34.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
node tests/phase34/eligibility.mjs index.html /tmp/phase35-eligibility.json ru es pt nl pl ot
node tests/phase28/matrix.mjs --mode opening --candidate index.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 35000 --work /tmp/phase35-opening --out /tmp/phase35-opening.json
node tests/phase9/simulate.mjs --artifact index.html --ai adaptive --seed 35009 --control direct --nation ot --difficulty veteran --hours 2160 --metrics --out /tmp/phase35-ottoman.json
```

国別の採決ルール、支配を失った拠点の投票不能、実際の協定・予算・自治、法案の前提、AIと部分委任、観戦先の読取と旧セーブを検証する。ブラウザーは390×844で通常プレイと観戦の両方を操作する。全期間比較の試行条件と結果は監査資料に掲載する。[Phase 35監査](audit/phase35.md)

## Phase 36 講和・人物・国家形成

```sh
git show d86d0bb:index.html > /tmp/phase35.html
npm run build
PHASE35_ARTIFACT=/tmp/phase35.html npm run test:phase36
PHASE35_ARTIFACT=/tmp/phase35.html npm test
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
node tests/phase36/compare.mjs /tmp/phase35.html index.html /tmp/phase36-controlled.json
node tests/phase28/matrix.mjs --mode opening --candidate index.html --candidate-only --count 9 --hours 2160 --jobs 1 --start 36000 --work /tmp/phase36-opening --out /tmp/phase36-opening.json
```

会戦・海戦に基づく条約の実際の執行、白紙講和、歴史選択の宣戦制約、戦場人事と軍功の整合、連邦へ向けた外交の履歴、旧セーブの差分を検証する。ブラウザーでは提案理由を読んで条約を締結する操作も確認する。史実・情勢と政策介入を含む全期間試験は監査資料のシードと操作条件を使う。[Phase 36監査](audit/phase36.md)

## Phase 37 モバイル・保存・全期間の対照試験

```sh
git show 0fd1f85:index.html > /tmp/phase36.html
git show 525aecf:index.html > /tmp/phase24.html
npm run build
PHASE24_ARTIFACT=/tmp/phase24.html PHASE36_ARTIFACT=/tmp/phase36.html npm run test:phase37
CHROMIUM_EXECUTABLE=/usr/bin/chromium node tests/phase37/mobile.mjs /tmp/phase36.html index.html /tmp/phase37-mobile.json
PHASE37_SOAK_BATCHES=24 CHROMIUM_EXECUTABLE=/usr/bin/chromium node tests/phase37/mobile.mjs /tmp/phase36.html index.html /tmp/phase37-soak.json
PHASE37_SOAK_BATCHES=120 CHROMIUM_EXECUTABLE=/usr/bin/chromium node tests/phase37/mobile.mjs /tmp/phase36.html index.html /tmp/phase37-soak-extended.json
node tests/phase28/benchmark.mjs --baseline /tmp/phase36.html --candidate index.html --out /tmp/phase37-performance.json
```

停止命令の直前までに完了した時間と、保存から復帰した時間を照合する。Workerの時間分割を有効・無効にして同じ命令列を実行する。比較ブラウザー試験はタブレットの縦横切り替え、地図の保持、描画面積、手動保存中のバックグラウンド移行を検証する。連続試験はスマートフォンの画面サイズを用い、進行中に通信を切断し、帰還後の自動保存から復帰する。

```sh
mkdir -p /tmp/re-37
node tests/phase28/matrix.mjs --mode opening --baseline /tmp/phase36.html --candidate index.html --count 100 --hours 720 --jobs 1 --start 37000 --work /tmp/re-37/opening-work --out /tmp/re-37/opening.json
node tests/phase28/matrix.mjs --mode custom --scenarios tests/phase37/campaigns.json --candidate index.html --candidate-only --jobs 2 --work /tmp/re-37/campaign-work --out /tmp/re-37/campaigns.json
```

全期間試験の作業ディレクトリを残すと、完走した試行をそのまま使って中断後に再開できる。監査では4試行をPhase 36の年次記録・最終セーブと照合し、旧セーブの承認キーを正規化した後にも2試行を再実行した。使用したビルドとコマンドは監査資料を参照。[Phase 37監査](audit/phase37.md)

## Phase 38以降の回帰・移行・ブラウザー試験

```sh
npm ci
npm run build
test -z "$(git status --porcelain -- index.html)"
bash tests/support/archived-regression.sh
npx playwright install chromium
PHASE38_SCREENSHOTS=test-results/phase38 npm run test:browser
```

公開前のビルド確認は、ビルド済み生成物をコミットしたクリーンな状態で実行する。保存の回帰試験は履歴中のPhase 10〜37の生成済みHTMLを使用する。CIは本編のWorkerを含むHTMLを再生成し、差分の有無、旧セーブ、回帰、Chromium操作を検証する。

| 対象 | 合格条件 |
|---|---|
| 命令経路 | 旧命令の直接送信と現行命令の重複送信が、費用・進捗・効果を変更しない。互換シナリオでは意図された命令が通る |
| AIと人間 | 同じ法的条件・国策の枠・費用・準備日数を使用する。委任の追加承認は統治ルールとして別途検証 |
| 保存 | 旧公開版から読み込み、既払分を一度決済。直後と再保存後に領土・人口・資産・命令の選択結果を比較 |
| カタログ | 同じ方針／法律の識別子を受け付けない。前提・排他・依存関係を機能ごとに検証 |
| UI | 旧採択入口が本編で表示されず、新画面で実際に採択できる。狭い端末で文書の横はみ出しと確定操作、保存した画像の視認性を確認 |
| 長期 | 公開版と同条件の対照で、年ごとの世界・決算・最終保存を比較。経済、軍事、領土などの相違は原因を記録 |

Phase 40では50／51票、51／51票、定足数、裁可、二院の片方の否決、審議中の支持変動、非常・歴史権限、二重効果、全経路の迂回防止を必須にする。期間、乱数シード、実行環境、未実施項目は監査に記録する。

## Phase 39の国家方針ツリー

```sh
audit_dir="$(mktemp -d)"
git show 5da1c2f:index.html > "$audit_dir/phase38.html"
npm run build
PHASE38_ARTIFACT="$audit_dir/phase38.html" npm run test:phase39
bash tests/support/archived-regression.sh
PHASE39_SCREENSHOTS=test-results/phase39 npm run test:browser
```

前提不足をWorkerの直接命令で拒否し、ANDの全条件、ORの各選択肢、排他、AIの採択、廃止済みIDの拒否を確認する。公開版のセーブから有償工事を再開し、同じ施設を一度だけ完成させる。PC、スマートフォン・タブレット相当の画面では、検索中の前提表示、拡大縮小、ドラッグ、ピンチ、全体表示、ミニマップと選択位置への移動を操作する。画像、合格件数、長期と開幕の比較を[監査](audit/phase39.md)に残す。

## Phase 40の法律と採決

`npm run build` 後に `npm run test:phase40` を実行する。旧公開版の実アーティファクトを含める場合は `bash tests/support/archived-regression.sh` を使う。独立の議会、必要票数、定足数、二院、裁可、史実の成立根拠、非常権限と代償、費用と旧セーブを検査する。共有本編では旧命令、AI委任、社会画面、国策が同じ立法手続きに接続され、施行前に徴税と徴兵が変わらないことを確認する。

`PHASE40_SCREENSHOTS=test-results/phase40 npm run test:browser` はPCとスマートフォン・タブレット相当の画面で、内政から法律画面への導線、英国両院の表示、提出と撤回を操作する。Chromiumの画面サイズ試験と実機試験を区別する。[監査結果](audit/phase40.md)
