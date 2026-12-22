# 革命と帝国

1789年から1815年を舞台とする、ブラウザ向けの歴史グランドストラテジーです。[公開版](https://zkwvygcf68-commits.github.io/revolution-and-empire/)

## 開発

Node.js 24 以上を使用します。`src/` がモジュール単位の編集元で、ルートの `index.html` が GitHub Pages 用の生成物です。生成物にはスタイル、ゲームデータ、Worker が含まれます。

```sh
npm run build
npm test
npm run test:diagnostics
npm run audit -- --jobs 2 --out /tmp/revolution-audit.json
```

`npm test` は配布物の再生成、Worker の時計、収支、通商、輸送、建設、セーブの回帰テストです。`test:diagnostics` は監査時の問題を再現する観測テストです。Phase 0 の配布版を固定して実行します。Phase 1 の修正後の挙動は `npm test` で検証します。

ブラウザスモークテストは Playwright と Chromium を使います。

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

インストール済みの Chromium を使う場合は `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser` で指定できます。

## Phase 0

- [監査結果と再現手順](docs/audit/phase0.md)
- [機能の棚卸しと依存関係](docs/audit/architecture.md)
- [Phase 1 の実装計画と開発ロードマップ](docs/roadmap.md)
- [長期シミュレーションの結果データ](docs/audit/phase0-baseline.json)

## Phase 1

- [変更内容、検証、セーブ移行](docs/audit/phase1.md)
- [全期間シミュレーションの結果](docs/audit/phase1-results.json)

## Phase 2

- [世界シミュレーションの実装と検証](docs/audit/phase2.md)
- [6か国の全期間シミュレーション](docs/audit/phase2-results.json)

## Phase 3

- [人口・経済・産業の実装と検証](docs/audit/phase3.md)
- [6か国の全期間シミュレーション](docs/audit/phase3-results.json)

## Phase 4

- [軍事・兵站の操作、実装と検証](docs/audit/phase4.md)
- [6か国の全期間シミュレーション](docs/audit/phase4-results.json)

## Phase 5

- [政治・革命・外交の操作と検証](docs/audit/phase5.md)
- [6か国の全期間シミュレーション](docs/audit/phase5-results.json)

## Phase 6

- [海軍・通商・植民地の操作と検証](docs/audit/phase6.md)
- [6か国の全期間シミュレーション](docs/audit/phase6-results.json)

## Phase 7

- [9か国の歴史・IF分岐、技術・制度と検証](docs/audit/phase7.md)
- [9か国×2モードの全期間シミュレーション](docs/audit/phase7-results.json)

## Phase 8

- [スマートフォン縦画面、統計、保存、プレイ品質](docs/audit/phase8.md)
- [GitHub Pagesのプレイ画面](https://zkwvygcf68-commits.github.io/revolution-and-empire/?scenario=grand&nation=fr)

## Phase 9

- 全期間キャンペーンの「世界・委任」で部分委任、完全委任、観戦を選べます。観戦中は国を切り替え、世界史年表を確認し、「この国を引き継ぐ」で操作を始められます。[観戦を開始](https://zkwvygcf68-commits.github.io/revolution-and-empire/?scenario=grand&control=spectator)
- 「通知 → 世界ニュース」で人事、宣戦・講和、革命、史料を閲覧できます。選択が必要な事件は「官報」で扱います。ゲーム内の「設定 → 歴史画・肖像画の出典」で作品の利用条件を確認できます。[Phase 30監査](docs/audit/phase30.md)
- 「外交 → 国家形成・連合協定」で、必要な州、参加国の支持、第三国の承認を確認できます。[Phase 31監査](docs/audit/phase31.md)
- 英国・オーストリアなどの「政治 → 固有の統治制度と議会」で、英国議会の議決、帝国議会の三会、ハプスブルクの地方協約を確認できます。[Phase 32監査](docs/audit/phase32.md)
- 「政治 → 内閣と制度改革 → 法律の審議と施行」で、22分野の現行制度と法案を確認できます。審議、採決、施行準備を経た法律は税収、徴募、通商、植民地などに反映されます。[Phase 33監査](docs/audit/phase33.md)
- [実装・監査・長期試験](docs/audit/phase9.md)
- [委任権限とAIの記録](docs/ai-design.md)
- [Phase 10 財政再建の設計](docs/economy-design.md)

## Phase 10

全期間キャンペーンの「財政・徴兵 → 国家予算・財政再建」で、予算配分、徴税、資金調達、債権者交渉、復員や財産売却を扱えます。[財政再建の監査](docs/audit/phase10.md) · [ポルトガルでプレイ](https://zkwvygcf68-commits.github.io/revolution-and-empire/?scenario=grand&nation=pt)

## Phase 21

全期間キャンペーンの「世界・委任 → 世界統計」で、実質生産、消費、投資、貿易、財政、食料不足の暦年累計を確認できます。[経済・財政・人口・内戦の監査](docs/audit/phase21.md)

## Phase 22

外交から不可侵、通商、共通の脅威に対する共同防衛を提案できます。宣戦の目的を選ぶと講和会議で追跡できます。[外交と講和の監査](docs/audit/phase22.md)

## Phase 27

シナリオ画面または「プレイ設定」の「サウンド」を開き、「音声を有効にする」を選びます。クラシック録音、効果音、環境音は個別に調整でき、曲一覧から演奏者と録音の権利を確認できます。

- [音声設計と再生成手順](docs/audio-design.md)
- [音源の利用条件](assets/audio/LICENSES.md)
- [配信・互換性の検証](docs/audit/phase27.md)

## Phase 28

同一シードでの改修前後の比較、政策を継続して選ぶエージェント、縦画面での通信断と復帰の試験を追加しました。[監査と計測結果](docs/audit/phase28.md) · [再現手順](docs/testing.md#phase-28)

フランス・英国・オーストリア・プロイセンでは「国家方針 → 方針ツリー → 拡張国家方針ツリー」から、政治の進路、地域工事、技術開発、外交を選べます。[Phase 34監査](docs/audit/phase34.md)

ロシア・スペイン・ポルトガル・オランダ・ポーランド・オスマン帝国でも方針ツリーを利用できます。国別の議案と議事録は「政治 → 固有の統治制度と議会」で確認できます。観戦時は「世界・委任 → 国家概要」で議会を閲覧できます。[Phase 35監査](docs/audit/phase35.md)

「外交 → 講和会議」では、AIの提案に条項とその判断理由が表示されます。歴史イベントからの宣戦にも既存の条約条件が適用されます。[Phase 36監査](docs/audit/phase36.md)

タブレットの縦画面でも下部メニューから各画面を開けます。自動保存を有効にしたプレイは、タブが非表示になった時点で停止して保存を試みます。「シナリオ・保存」で自動保存枠を選び、「保存から再開」を押すと停止状態で復帰します。[Phase 37監査](docs/audit/phase37.md)
