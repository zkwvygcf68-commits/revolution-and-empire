# 機能台帳

Phase 40時点の共有本編を基準とする。変更前にこの表で正本、既存入口、効果、AI、互換範囲を確認し、実装後に表と試験を更新する。入力の別名は同じ処理への入口として記載する。画面の選択状態、見積もり、Workerからの表示用応答は正本に含めない。

| 機能 | 正本・効果を適用する実装 | 人間の入口・画面 | AI・定期処理 | 廃止・統合・維持の判断 |
|---|---|---|---|---|
| 国家方針 | `focusCampaigns[国]`。定義は `focus-campaigns-1789.json`、検証と進捗は `focus-campaigns.js`。執行日に費用と各制度の条件を再確認 | 国家方針 → `focus-campaign-order` | `world-ai.js` → `issueAiOrder` → `national-focus`。同じ執行処理 | カタログがある共有本編で旧 `strategy-focus` の新規実行を廃止。既払の進行中データは `strategy.js` で一度決済。短編、旧非共有セーブ、新方針が未定義の国に旧入口を限定。Phase 39で主要事業とその前提に絞り込み、廃止された工事・研究・普及は旧セーブの決済と履歴に限定。ツリーはWorkerのAND・OR・排他を表示 |
| 国家長期計画・目的 | `relations.nationalAi` の戦略と年次計画、`history.events` の国別進路、`campaign.js`／`world-review.js` の終局目標 | 国家概要、観戦、人物・歴史イベント、終局 | `national-ai.js` が計画を更新。国別の節目は `history.js`／`national-programmes.js` が処理 | 年次計画、イベント分岐、終局評価の責務を維持。国家方針と同一の支出・効果に触れる施策はPhase 39で照合 |
| 法律・立法 | `institutions[国].statutes`、`.bill`、`.statuteArchive`。財政・兵・社会は `statutes.js` の現行法を参照 | 政治 → 法律の審議と施行 → `institution-order` | 国策とAIは `institution`。旧 `enact` と全国社会改革は提出の別名。史実と非常権限は根拠を記録 | 旧 `.laws` は移行元および短期・非共有互換。共有本編の法案操作は一つ |
| 議会・採決 | `statutes.js` に実際の票決・裁可、`westminster.js` に両院、`national-councils.js` に該当する固有会議の代表と規則 | 政治 → 法案。各管轄の議決は `realm-council-order` | AIと国策は同じ議会で採決。汎用利益集団は固有議会では政治的支持として反映 | 英国の独立した汎用100票判定を廃止。帝国議会・諸領会議の別管轄の決議を維持 |
| 元首・政府・人事 | `nations.states[国].government` の統治状態、`people.courts` の役職・王位、国別 `politics` の正統性・派閥。関係は `people.js` | 政治・人物 → `people-order`、旧人事は `strategy-advisor` | 人物適格性と国別人事は `world-orders.js`→`people.js`。軍は `assignGeneral` も使用 | 官職、統治能力、将軍任命の職掌を維持。旧顧問由来の効果が重なる範囲をPhase 40・44で検証 |
| 選挙 | `politics.js`／`institutions.js` の選挙日・議席。英国は `westminster.js` の庶民院と内閣 | 政治・固有議会 → `realm-council-order` | 定期選挙、固有政治AI、政体変更 | 議会でない利益集団の影響力と、固有議会の法定票数を分離 |
| 社会改革・革命 | 全国の税・参政権の現行法は法令台帳、社会不満と人口、組織と内戦は `society.js`／`population.js`／`civic-movements.js` | 内政の全国改革 → 法律・議会。地域救済・弾圧 → `social-policy`。終戦交渉 → `revolution-accord` | AIも全国改革を即時施行できず、正式な法案を提出 | 地域行政と全国立法を分離。旧全国改革の支払・施行を本編から廃止 |
| 非常権限・戦時立法 | 戦時増税と徴兵枠の法的根拠は法令台帳。残人数、代償、再発動条件は `politics.js` | 政治 → 戦時財源・個別徴兵枠。旧 `political-bill` は共有本編では同じ命令へ | 通常立法や危機時の非常権限を共通検証。英国は両院と裁可で決定 | 戦時増税は終戦時に失効。消費済み徴兵枠と非常権限の成立を記録 |
| 財政・予算・公債 | `nations.states` の `account`・予算・財政計画、`finance.js` の予算・債務・日次会計。内閣方針は `cabinetPolicies` | 財政 → `finance-order`、政治 → `cabinet-policy`、予算権のある固有議会 | `fiscal-ai.js` → `budget-plan`、`fiscal-debt` 等。議会は支出枠を許可 | 予算実績、配分方針、議会の支出許可を維持。上書き・合算の優先順位をPhase 41、再建をPhase 45 |
| 税制 | `nations.js` の `taxReform`・徴収、`finance.js` の税負担、社会法／法令／戦時増税の入力 | 財政の税制改革、政治の戦時法、法律の税カテゴリー | `fiscal-equity` と政治・歴史の入力を日次決算が読む | 徴税能力、税率、制度上の許可を区別し、Phase 40–41で同種改革の競合・二重徴収を確認 |
| 徴兵・編成・軍制 | `population.js` の労働・人口、`nations.js` の動員、`formation.js` の訓練、`military.troops`、`landforces.js` の兵種・補給 | 陸軍・経済 → `issue-levy`／`issue-formation`、政治 → 徴兵法 | `raise`、部隊補充、予備役配分 `theaters.js` | 制度を定める法律と個別の徴兵を維持。旧法の徴兵枠と新法の許可はPhase 40–41で照合 |
| 移動・会戦・軍事政策 | `military.troops`／`.battles`、`land` の作戦・補給・要塞、`operations.js`／`theaters.js` の複数軍編成・作戦 | 地図・陸軍・兵站 → `issue-march`、`retreat-army`、`land-operation` | AIは `move`／`field-retreat`／`land-operation`。会戦と補給は時間更新 | 会戦中の即時撤退と作戦上の後退は異なる。Phase 38で会戦撤退時の占領更新例外を解消 |
| 外交・宣戦・講和 | `relations.pairs`、`war-aims.js`、`congress.js`、`diplomatic-accords.js`。旧短編の対敵状態は `diplomacy.js` | 外交 → `world-diplomatic-order` と講和会議、短編のみ `conclude-treaty` | `peace-ai.js` と `strategic-diplomacy.js` が共通の見積もりを呼ぶ | 共通ルールを維持。旧講和の本編使用不可の検証を残す。Phase 43・46で実戦と条約結果の接続を改善 |
| 国家形成・国家再編 | `state-formation.js` の形成・承認と `statehood.js` の国家登録・資産・領土移管、`realm-ledger.js` の関係 | 国家形成、講和・独立 → `statehood-order`／`congress` | 国家形成の準備はAI、占領と人口は共通世界。決済は同じ移管処理 | 準備・承認と資産移管を維持。Phase 46で戦略判断を改善 |
| 建設・投資 | 国別 `construction` の工事キュー、`industry`／`economy.js` の地域施設・資材。見積もりは `construction.js` | 建設・地図 → `start-construction`／`construction-batch`／優先・停止 | `build` を国家AI・方針が実行。民間投資と公共工事は別主体 | 通常工事と同じ指示を量産する方針をPhase 39で精査。通常工事の台帳と決済を再利用 |
| 研究・技術普及 | `development` の研究・財源、`technology-rollout.js` の州別の普及と設備。国と州の効果を別計算 | 技術・制度 → `strategy-development` | 学習・共同研究、AIと方針が同じ研究・州別施工処理を利用 | 研究完了と地域の実装を維持。旧方針の研究効果は移行時に明示 |
| 経済・人口・市場 | `nations` の国別在庫、会計・貿易、`population.provinces`、`industry.js` の地域生産、`economic-accounts.js`／`quality.js` の集計 | 経済・市場、人口、統計 | 日次の生産・需給・決済、月次の人口・民間投資。旧短編では `economy.js` のシナリオ経済 | 短編と本編の経済を区別。統計は台帳から派生し、経済条件を直接変更しない |
| 通商・海軍 | 国別通商契約、`maritime.js` の航路・取引、`naval.js` の艦隊・封鎖・戦闘、`nations.js` の資源・決済 | 通商・海軍 → `trade-order`、`fleet-mission`、`yard-order` | `world-orders.js` → 取引・船団・艦隊の共通処理。出荷元・受取数・費用を決済 | 外交上の通商協定と実物の契約を区別。Phase 41の法律・予算との権限衝突を確認 |
| 植民地 | `colonies.js` の領ごとの自治・労働制度、`maritime.js` の管理操作、本国法の `statutes.js` | 植民地 → `colony-order`、政治・法律の植民地法案 | `colonial-policy` と国別議会・国家方針から変更。生産・支出へ反映 | 自治／廃止のローカル入口はPhase 41で本国法と権限照合。地域別実施と全国法は区別 |
| 歴史・通知 | `history.events` の発生・期限・選択、`governance.timeline` の記録、`dispatch-news.js` の分類、`event-popup.js` の表示キュー | 歴史、世界ニュース、ポップアップ → `strategy-event` | 共通の歴史条件、`history-choice`。旧短編は `strategy.events` | 選択と通知を維持。例外立法の根拠をPhase 40、史実条件をPhase 44で監査 |
| AI委任・観戦 | `governance` の権限・国・承認、`nationalContexts` の国別内政。観察対象は表示用 | 世界画面 → `governance-config`／`governance-approval`／`governance-takeover` | `issueAiOrder` → `executeWorldOrder`。予算・許可には委任制約 | 観察先に世界の決済を置かない。旧コンテキスト欄は同じ国別項目へ同期 |
| 地図・国家表示 | 所有と支配は `military.territory`。地図定義は `src/data/`、国の名称・旗は `country-identity.js`、ラベルは `map-country-labels.js` | Canvas・州・国家詳細・建設対象 | Workerの支配・国家再編の差分から表示 | 国ID、政体の表示名、実際の支配、史料表示を区別。描画キャッシュにルールを持たせない |
| 保存・統計・音声 | `save.js` がWorker状態を直列化、`save-store.js` が保存枠、`quality.js`／`world-report.js` が実績を集計、音声はUI設定 | 保存、統計、報告、設定、楽曲 | 保存・報告の時点、音声はUIの通知とゲーム状態のみ参照 | 音声・設定とシミュレーション乱数は分離。互換は [保存規約](save-migration.md) に記録 |
