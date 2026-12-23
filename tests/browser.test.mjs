import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
});
const url = 'http://127.0.0.1:3000/';
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const open = async (viewport, touch = false) => {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://127.0.0.1:3000/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/assets/art/')) {
      if (!/^\/assets\/art\/[a-z0-9-]+\.webp$/.test(path)) return route.fulfill({ status: 404 });
      return route.fulfill({ body: await readFile(new URL('..' + path, import.meta.url)), contentType: 'image/webp',
        headers: { 'cache-control': 'public, max-age=600' } });
    }
    if (!path.startsWith('/assets/audio/')) return route.fulfill({ body: html, contentType: 'text/html; charset=UTF-8' });
    if (!/^\/assets\/audio\/(music|effects|ambience)\/[a-z0-9-]+\.mp3$/.test(path)) return route.fulfill({ status: 404 });
    const data = await readFile(new URL('..' + path, import.meta.url));
    const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    if (!range) return route.fulfill({ body: data, contentType: 'audio/mpeg' });
    const from = Number(range[1]);
    const to = range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    if (from > to) return route.fulfill({ status: 416, headers: { 'content-range': `bytes */${data.length}` } });
    return route.fulfill({ status: 206, body: data.subarray(from, to + 1), contentType: 'audio/mpeg',
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${data.length}` } });
  });
  return { page, errors };
};

test.after(() => browser.close());

for (const [label, width, height, touch] of [
  ['desktop', 1440, 900, false],
  ['tablet', 768, 1024, true],
  ['phone landscape', 844, 390, true],
  ['phone portrait', 390, 844, true],
]) {
  test(label + ' loads the published Worker and opens map, treasury and navy', async () => {
    const { page, errors } = await open({ width, height }, touch);
    try {
      await page.goto(url);
      await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#date')?.textContent.includes('1792年4月20日'));
      assert.ok(await page.locator('canvas').first().isVisible());
      const portraitDock = await page.locator('#portrait-dock').isVisible();
      if (portraitDock) await page.locator('[data-module-group="country"]').tap();
      await page.getByRole('tab', { name: '財政・徴兵', exact: true }).click();
      assert.match(await page.locator('#economy-heading').textContent(), /フランス/);
      if (portraitDock) await page.locator('[data-module-group="military"]').tap();
      await page.getByRole('tab', { name: '海軍・通商', exact: true }).click();
      await page.getByRole('button', { name: '輸入と禁輸', exact: true }).click();
      assert.ok(await page.locator('#sea-partner').isVisible());
      assert.ok((await page.locator('#sea-partner option').count()) > 1);
      const limits = await page.evaluate(() => {
        const nav = document.querySelector('#maritime-tab').getBoundingClientRect();
        const clock = document.querySelector('.clock').getBoundingClientRect();
        return { nav: nav.right, clock: clock.right, viewport: document.documentElement.clientWidth };
      });
      assert.ok(limits.nav <= limits.viewport);
      assert.ok(limits.clock <= limits.viewport);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

test('phone landscape keeps the country and suspended date after save, reload, and resume', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('heading', { name: 'イギリス 1789–1815年', exact: true }).waitFor();
    await button('作戦を立てる').click();
    await button('シナリオ・保存').click();
    await button('保存').click();
    await page.waitForFunction(() => document.querySelector('#campaign-message')?.textContent.includes('保存しました'));
    await page.reload();
    await button('保存から再開').click();
    await page.getByRole('tab', { name: '財政・徴兵', exact: true }).click();
    assert.match(await page.locator('#economy-heading').textContent(), /イギリス/);
    assert.match(await page.locator('#econ-ledger').textContent(), /国家債務[\s\S]*2,350,000/);
    assert.match(await page.locator('#date').textContent(), /1789年1月1日/);
    assert.ok(await button('時間を進める').isVisible());
    await button('シナリオ・保存').click();
    const download = page.waitForEvent('download');
    await button('書き出す').click();
    const data = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(data.scenarioId, 'grand-gb');
    assert.equal(data.version, 29);
    assert.equal(data.time.paused, true);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone landscape can open each new nation and conclude a defensive alliance from diplomacy', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  try {
    for (const [nation, name] of [['pr', 'プロイセン'], ['ru', 'ロシア'], ['at', 'ハプスブルク領']]) {
      await page.goto(url + '?scenario=grand&nation=' + nation);
      await page.getByRole('heading', { name: name + ' 1789–1815年' }).waitFor();
      await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
      await page.getByRole('tab', { name: '外交', exact: true }).click();
      await page.getByText('世界の戦争・同盟とAIの判断', { exact: true }).click();
      assert.match(await page.locator('#world-wars').textContent(), /交戦中の国家なし/);
    }
    await page.locator('#diplomacy-country').selectOption('ru');
    await page.getByRole('button', { name: '防衛同盟', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#diplomacy-status')?.textContent === '防衛同盟');
    assert.match(await page.locator('#world-alliances').textContent(), /ハプスブルク領・ロシア/);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone landscape shows regional prices, occupations and a staged construction estimate', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  const tab = name => page.getByRole('tab', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await tab('財政・徴兵').click();
    await page.getByText('市場・生産', { exact: true }).click();
    await page.locator('#industry-goods tr').first().waitFor();
    assert.equal(await page.locator('#industry-goods tr').count(), 13);
    await page.locator('#industry-region').selectOption('paris');
    assert.match(await page.locator('#industry-access').textContent(), /市場アクセス/);
    await tab('内政・革命').click();
    await page.getByText('職業・雇用・暮らし', { exact: true }).click();
    await page.locator('#demographics-pops tr').first().waitFor();
    assert.equal(await page.locator('#demographics-pops tr').count(), 12);
    await tab('建設').click();
    await page.locator('#construction-kind').selectOption('ironworks');
    assert.match(await page.locator('#construction-cost').textContent(), /125日.*建築資材.*作業員/);
    assert.match(await page.locator('#construction-effect').textContent(), /鉄鉱石.*石炭/);
    await tab('海軍・通商').click();
    await page.getByRole('button', { name: '輸入と禁輸', exact: true }).click();
    assert.equal(await page.locator('#sea-good option').count(), 13);
    await page.locator('#sea-good').selectOption('iron');
    assert.ok(await page.locator('#sea-units').isVisible());
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone landscape can refit a formation and send two armies to a staging point', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await page.locator('#army-picker').selectOption('north');
    assert.match(await page.locator('#land-status').textContent(), /標準野戦編制.*組織率/);
    assert.match(await page.locator('#land-stores').textContent(), /食料.*飼料.*装備.*弾薬/);
    await page.getByRole('tab', { name: '軍編成', exact: true }).click();
    await page.getByRole('button', { name: '兵種を変更', exact: true }).click();
    await page.locator('#formation-army').selectOption('north');
    await page.locator('#formation-template').selectOption('mobile');
    await page.waitForFunction(() => !document.querySelector('#formation-confirm').disabled);
    assert.match(await page.locator('#formation-cost').textContent(), /使用する軍需品/);
    await page.locator('#formation-confirm').click();
    await page.waitForFunction(() => document.querySelector('#formation-feedback').textContent.includes('編制を変更'));
    await page.getByRole('button', { name: '軍団を編成', exact: true }).click();
    await page.locator('#formation-other').selectOption('rhine');
    await page.waitForFunction(() => !document.querySelector('#formation-confirm').disabled);
    await page.locator('#formation-confirm').click();
    await page.locator('#field-operations summary').click();
    await page.locator('#operation-corps').selectOption('corps-1');
    await page.locator('#operation-staging').selectOption('paris');
    await page.locator('#operation-destination').selectOption('reims');
    await page.locator('#operation-launch').click();
    await page.waitForFunction(() => document.querySelector('#operation-status').textContent.includes('集結中'));
    await page.locator('#operation-status button').click();
    await page.waitForFunction(() => document.querySelector('#operation-status').textContent.includes('中止'));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait previews logistics before ordering a frontline defence', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="military"]').tap();
    await page.locator('#module-dialog').getByRole('tab', { name: '軍編成', exact: true }).tap();
    await page.locator('#field-operations summary').tap();
    await page.locator('#operation-kind').selectOption('defence');
    await page.locator('#operation-armies input[value="north"]').check();
    await page.locator('#operation-destination').selectOption('reims');
    await page.locator('#operation-preview').tap();
    await page.waitForFunction(() => document.getElementById('operation-estimate').textContent.includes('到着後の補給'));
    assert.match(await page.locator('#operation-estimate').textContent(), /維持費の見込/);
    await page.locator('#operation-launch').tap();
    await page.waitForFunction(() => document.getElementById('operation-status').textContent.includes('進軍中'));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait can charter a province and observe the new sovereign country', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-dock-tab="diplomacy-tab"]').tap();
    await page.locator('#statehood-panel summary').tap();
    await page.locator('#statehood-action').selectOption('charter');
    await page.locator('#statehood-target').selectOption('lyon');
    await page.locator('#statehood-preview').tap();
    await page.waitForFunction(() => document.getElementById('statehood-feedback').textContent.includes('14,500'));
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#statehood-confirm').tap();
    await page.waitForFunction(() => document.getElementById('statehood-feedback').textContent.includes('リヨン自治国'));
    assert.match(await page.locator('#statehood-chronicle').textContent(), /リヨン自治国が成立/);
    await page.locator('#open-world').tap();
    await page.locator('#world-country').selectOption('state-1');
    await page.waitForFunction(() => document.getElementById('world-country-heading').textContent === 'リヨン自治国');
    assert.match(await page.locator('#world-overview').textContent(), /政府所在地.*リヨン/);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone landscape can appoint a minister, arrange passage and preview a peace congress', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await page.getByRole('tab', { name: '政治', exact: true }).click();
    await page.locator('#pol-institutions > summary').click();
    assert.match(await page.locator('#pol-head').textContent(), /ハノーヴァー家/);
    await page.locator('#pol-cabinet label').filter({ hasText: '財務大臣' }).locator('select').selectOption('aristocrats');
    await page.waitForFunction(() => document.querySelector('#pol-institution-feedback').textContent.includes('閣僚を任命'));
    await page.locator('#pol-statutes > summary').tap();
    await page.locator('#pol-statute-laws').getByText('施行費', { exact: false }).first().waitFor();
    await page.getByRole('tab', { name: '外交', exact: true }).click();
    await page.locator('#diplomacy-country').selectOption('pt');
    await page.getByRole('button', { name: '軍事通行権', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#treaty-agreements').textContent.includes('自国軍の通行権'));
    await page.locator('#diplomacy-country').selectOption('fr');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '宣戦布告', exact: true }).click();
    await page.locator('#congress-panel summary').click();
    await page.getByRole('button', { name: '署名を確認', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#congress-votes').textContent.includes('拒否'));
    assert.ok(await page.locator('#congress-sign').isDisabled());
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone landscape opens overseas charts and manages a shipyard and colonial administration', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await page.locator('#region-picker').selectOption('india-overseas');
    assert.equal(await page.locator('#region-picker option:checked').textContent(), 'インド洋');
    await page.getByRole('tab', { name: '海軍・通商', exact: true }).click();
    assert.match(await page.locator('#sea-manifest').textContent(), /戦列艦.*船体.*艦内食料.*日分/);
    await page.getByRole('button', { name: '造船・修理', exact: true }).click();
    await page.locator('#yard-fleet').selectOption('home');
    await page.locator('#yard-port').selectOption('london');
    await page.locator('#yard-class').selectOption('merchant');
    await page.waitForFunction(() => document.querySelector('#yard-quote').textContent.includes('42日'));
    await page.getByRole('button', { name: '造船を開始', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#yard-projects').textContent.includes('商船を建造'));
    await page.getByRole('button', { name: '海外領・船団', exact: true }).click();
    await page.locator('#colony-region').selectOption('jamaica');
    assert.match(await page.locator('#colony-administration').textContent(), /奴隷制あり/);
    await page.getByRole('button', { name: '自治を拡大', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#colony-administration').textContent.includes('自治 31%'));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone landscape opens the Polish campaign and retains research policy after reload', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=pl');
    await page.getByRole('heading', { name: /ポーランド.*1789–1815年/ }).waitFor();
    assert.equal(await page.locator('#grand-nation option').count(), 10);
    await button('作戦を立てる').click();
    await page.getByRole('tab', { name: '国家方針', exact: true }).click();
    await page.locator('#focus-campaign > summary').click();
    await page.locator('#focus-search').fill('五月憲法への投票');
    await page.locator('#focus-graph').getByRole('button', { name: /五月憲法への投票/ }).waitFor();
    await button('人物・イベント').click();
    await button('フーゴ・コウォンタイを登用').click();
    await button('技術・制度').click();
    await button('研究予算を承認').click();
    await button('初等学校と教員養成を研究').click();
    await page.getByText('研究中　0 / 145点', { exact: true }).waitFor();
    const widths = await page.locator('#strategy-panel').evaluate(panel => ({
      content: panel.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    assert.ok(widths.content <= widths.viewport);
    await button('シナリオ・保存').click();
    await button('保存').click();
    await page.waitForFunction(() => document.querySelector('#campaign-message')?.textContent.includes('保存しました'));
    await page.reload();
    await button('保存から再開').click();
    await page.getByRole('tab', { name: '国家方針', exact: true }).click();
    await button('技術・制度').click();
    assert.equal(await button('研究予算を停止').getAttribute('aria-pressed'), 'true');
    assert.ok(await page.getByText('研究中　0 / 145点', { exact: true }).isVisible());
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('a 320×568 touch screen keeps map controls in bounds and can search, zoom and rotate', async () => {
  const { page, errors } = await open({ width: 320, height: 568 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await button('作戦を立てる').tap();
    assert.ok(await page.locator('#portrait-dock').isVisible());
    assert.ok(await page.locator('#portrait-speed').isVisible());
    assert.equal(await page.locator('#detail-body').isVisible(), false);
    const bounds = await page.evaluate(() => ['#portrait-speed', '#map', '#open-map-search', '#portrait-dock']
      .map(id => document.querySelector(id).getBoundingClientRect().toJSON()));
    assert.ok(bounds.every(box => box.left >= 0 && box.right <= 320 && box.bottom <= 568));
    assert.ok(bounds[1].height > 300);
    assert.ok(bounds[2].height >= 44 && bounds[3].height >= 48);
    await button('検索').tap();
    await page.locator('#map-search-query').fill('リール');
    await page.locator('#map-search-results button').filter({ hasText: 'リール' }).first().tap();
    assert.equal(await page.locator('#detail-title').textContent(), 'リール');
    assert.ok(await page.locator('#detail-body').isVisible());
    await button('詳細を折りたたむ').tap();
    await button('拡大').tap();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const marker = page.locator('.army-marker').first();
    const position = await marker.evaluate(node => node.style.transform);
    const cdp = await page.context().newCDPSession(page);
    const points = (left, right) => [{ x: left, y: 270, id: 0 }, { x: right, y: 270, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(54, 201) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(36, 221) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(before => document.querySelector('.army-marker').style.transform !== before, position);
    await page.locator('#map-mode').selectOption('terrain');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => document.getElementById('portrait-dock').hidden);
    await page.getByRole('tab', { name: '国家方針', exact: true }).click();
    assert.ok(await page.locator('#strategy-panel').isVisible());
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait tutorial, difficulty, statistics and automatic saves use the live worker', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.locator('#campaign-dialog').getByRole('button', { name: 'チュートリアル' }).tap();
    assert.equal(await page.locator('#tutorial-title').textContent(), '地図を読む');
    await button('次へ').tap();
    assert.equal(await page.locator('#tutorial-title').textContent(), '軍に命令する');
    await button('画面を開く').tap();
    assert.ok(await page.locator('#formation-panel').isVisible());
    await page.locator('[data-module-group="menu"]').tap();
    await page.locator('#module-dialog').getByRole('button', { name: 'プレイ設定' }).tap();
    await page.locator('#options-difficulty').selectOption('assisted');
    await page.waitForFunction(() => document.querySelector('#options-feedback').textContent.includes('反映'));
    await page.locator('#options-research').check();
    await page.waitForFunction(() => document.querySelector('#options-feedback').textContent.includes('反映'));
    await page.locator('#options-dialog').getByRole('button', { name: '閉じる' }).tap();
    await page.locator('#module-dialog').getByRole('button', { name: '閉じる' }).tap();
    await page.locator('#portrait-speed').selectOption('2400');
    await button('時間を進める').tap();
    await page.waitForFunction(() => !document.getElementById('date').textContent.includes('1789年1月1日'));
    await button('一時停止').tap();
    await button('主要指標と統計を見る').tap();
    await page.locator('#statistics-period').selectOption('daily');
    await page.waitForFunction(() => document.querySelectorAll('#statistics-rows tr').length > 1);
    assert.match(await page.locator('#statistics-overview').textContent(), /国家債務/);
    await page.locator('[data-module-group="menu"]').tap();
    await page.locator('#portrait-campaign').tap();
    await page.locator('#save-slot').selectOption('auto');
    await page.waitForFunction(() => document.querySelector('#campaign-saved').textContent.includes('保存日時'));
    const download = page.waitForEvent('download');
    await button('書き出す').tap();
    const data = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(data.quality.preferences.difficulty, 'assisted');
    assert.equal(data.quality.preferences.autoResearch, true);
    assert.equal(data.time.paused, true);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait saves independent slots and validates exports before importing', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const dialog = page.locator('#campaign-dialog');
  try {
    await page.goto(url + '?scenario=grand&nation=pl');
    await dialog.getByRole('heading', { name: /ポーランド/ }).waitFor();
    await dialog.locator('#save-slot').selectOption('2');
    await dialog.getByRole('button', { name: '保存', exact: true }).tap();
    await page.waitForFunction(() => document.querySelector('#campaign-message').textContent.includes('保存しました'));
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: '書き出す' }).tap();
    const file = await readFile(await (await download).path());
    await dialog.locator('#save-slot').selectOption('3');
    await dialog.locator('#save-file').setInputFiles({ name: 'corrupt.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await page.waitForFunction(() => document.querySelector('#campaign-message').textContent.includes('有効なセーブ'));
    assert.equal(await dialog.getByRole('button', { name: '保存から再開' }).isDisabled(), true);
    await dialog.locator('#save-file').setInputFiles({ name: 'campaign.json', mimeType: 'application/json', buffer: file });
    await page.waitForFunction(() => document.querySelector('#campaign-message').textContent.includes('保存枠に読み込み'));
    await dialog.getByRole('button', { name: '保存から再開' }).tap();
    await page.waitForFunction(() => document.querySelector('#date').textContent.includes('1789年1月1日') && !document.getElementById('campaign-dialog').open);
    assert.equal(new URL(page.url()).searchParams.get('slot'), '3');
    assert.ok(await page.getByRole('button', { name: '時間を進める' }).isVisible());
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait can find an army, inspect a route and issue a movement order', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await button('作戦を立てる').tap();
    await button('検索').tap();
    await page.locator('#map-search-kind').selectOption('army');
    await page.locator('#map-search-query').fill('北部軍');
    await page.locator('#map-search-results button').filter({ hasText: '北部軍' }).first().tap();
    assert.match(await page.locator('#detail-title').textContent(), /北部軍/);
    await button('検索').tap();
    await page.locator('#map-search-kind').selectOption('province');
    await page.locator('#map-search-query').fill('パリ');
    await page.locator('#map-search-results button').filter({ hasText: 'パリ' }).first().tap();
    await page.waitForFunction(() => document.querySelector('#march-summary').textContent.includes('パリまで'));
    const march = button('移動を命令');
    assert.ok(await march.isVisible());
    await march.tap();
    await page.waitForFunction(() => document.querySelector('#army-status').textContent.includes('パリ'));
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait spectator can browse a nation and take control without resetting the campaign', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&control=spectator&nation=pt&seed=1790');
    await page.locator('#campaign-start').tap();
    await page.locator('#open-world').tap();
    await page.waitForFunction(() => document.querySelector('#world-country-heading').textContent === 'ポルトガル');
    assert.ok(!(await page.locator('#issue-march').isVisible()));
    assert.equal(await page.locator('#world-mode').inputValue(), 'spectator');
    await page.locator('#world-country').selectOption('se');
    await page.waitForFunction(() => document.querySelector('#world-country-heading').textContent === 'スウェーデン');
    assert.match(await page.locator('#world-overview').innerText(), /民間人口/);
    assert.ok(await page.locator('#world-timeline').isVisible());
    const width = await page.locator('#world-dialog').evaluate(node => node.getBoundingClientRect().right);
    assert.ok(width <= 390);
    const date = await page.locator('#date').textContent();
    page.once('dialog', prompt => prompt.accept());
    await page.locator('#world-takeover').tap();
    await page.waitForFunction(() => location.search.includes('nation=se') && !location.search.includes('takeover'));
    await page.locator('body').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.getElementById('economy-heading').textContent.includes('スウェーデン'));
    assert.equal(await page.locator('#date').textContent(), date);
    assert.equal(await page.locator('#toggle-time').getAttribute('aria-label'), '時間を進める');
    await page.locator('#open-world').tap();
    assert.equal(await page.locator('#world-mode').inputValue(), 'direct');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait spectator shows distinct national strategies and annual plans', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&control=spectator&nation=gb&seed=1790');
    await page.locator('#campaign-start').tap();
    await page.locator('#portrait-speed').selectOption('2400');
    await page.getByRole('button', { name: '時間を進める', exact: true }).tap();
    await page.waitForFunction(() => !document.getElementById('date').textContent.includes('1789年1月1日'));
    await page.getByRole('button', { name: '一時停止', exact: true }).tap();
    await page.locator('#open-world').tap();
    const overview = page.locator('#world-overview');
    await page.waitForFunction(() => document.getElementById('world-overview').textContent.includes('海外権益と通商の維持'));
    assert.match(await overview.innerText(), /AIの国家戦略/);
    assert.match(await overview.innerText(), /年間計画/);
    await page.locator('#world-country').selectOption('pr');
    await page.waitForFunction(() => document.getElementById('world-overview').textContent.includes('戦略的な領土拡張'));
    assert.match(await overview.innerText(), /備蓄目標/);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait partial delegation submits only the configured fields and returns to direct control', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.locator('#campaign-start').tap();
    await page.locator('#open-world').tap();
    await page.locator('#world-mode').selectOption('partial');
    const trade = page.getByRole('group', { name: '貿易', exact: true });
    await trade.getByRole('checkbox', { name: 'この分野を委任' }).check();
    await trade.getByLabel('貿易の予算上限').fill('2430');
    await page.locator('#world-save-config').tap();
    await page.waitForFunction(() => document.querySelector('#world-status').textContent.includes('反映'));
    assert.equal(await trade.getByLabel('貿易の予算上限').inputValue(), '2430');
    await page.locator('#world-mode').selectOption('direct');
    await page.locator('#world-save-config').tap();
    assert.equal(await page.locator('#world-mode').inputValue(), 'direct');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('portrait fiscal panel previews and applies a funding change and displays fiscal statistics', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=pt');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.locator('#economy-tab').tap();
    await page.locator('#fiscal-panel > summary').tap();
    await page.locator('#fiscal-category').selectOption('education');
    await page.locator('#fiscal-rate').selectOption('75');
    await page.locator('#fiscal-preview').tap();
    await page.locator('#fiscal-apply').tap();
    await page.waitForFunction(() => document.querySelector('#fiscal-feedback').textContent.includes('歳出配分'));
    assert.match(await page.locator('#fiscal-spending').innerText(), /教育[\s\S]*75%/);
    await page.locator('#fiscal-details > summary').tap();
    await page.waitForFunction(() => document.getElementById('fiscal-groups').childElementCount > 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('phone portrait selects a war aim and displays the conference voting factors', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await page.locator('[data-dock-tab="diplomacy-tab"]').click();
    await page.locator('#diplomacy-country').selectOption('fr');
    await page.getByLabel('宣戦目的').selectOption({ label: '通商権' });
    const confirmation = new Promise(resolve => {
      page.once('dialog', async dialog => {
        const text = dialog.message();
        await dialog.accept();
        resolve(text);
      });
    });
    await page.getByRole('button', { name: '宣戦布告', exact: true }).click();
    assert.match(await confirmation, /通商権/);
    await page.waitForFunction(() => document.querySelector('#war-aim-summary').textContent.includes('通商権'));
    await page.locator('#congress-panel summary').click();
    assert.match(await page.locator('#congress-aims').textContent(), /通商権/);
    await page.getByRole('button', { name: '署名を確認', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#congress-votes').textContent.includes('貢献'));
    assert.equal(await page.locator('#congress-sign').isDisabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait signs reciprocal trade and non-aggression agreements', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    await page.locator('[data-dock-tab="diplomacy-tab"]').tap();
    await page.locator('#diplomacy-country').selectOption('pt');
    await page.getByRole('button', { name: '通商協定', exact: true }).tap();
    await page.waitForFunction(() => document.querySelector('#treaty-agreements').textContent.includes('通商協定が有効'));
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '不可侵協定', exact: true }).tap();
    await page.waitForFunction(() => document.querySelector('#treaty-agreements').textContent.includes('不可侵協定が有効'));
    assert.ok(await page.getByRole('button', { name: '宣戦布告', exact: true }).isDisabled());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});


test('phone portrait loads an AI offer in a separate peace conference and signs its territorial treaty', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-gb' });
  const declared = worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'fr' }, 'world-diplomatic-result');
  assert.ok(declared.result.title);
  const joined = worker.inspect(`(() => {
    const war = bilateral(world, 'gb', 'fr').war;
    war.offer = { proposer: 'fr', countryId: 'gb', warId: war.id,
      clauses: [{ kind: 'cession', from: 'fr', to: 'gb', provinceId: 'rouen' }],
      reason: '占領と継戦負担を比較し、ルーアンの割譲を受け入れる。' };
    bilateral(world, 'es', 'fr').alliance = true;
    return executeWorldOrder(world, 'es', { type: 'join-war', warId: war.id });
  })()`);
  assert.ok(joined.title, joined.error);
  const save = worker.snapshot();
  save.territory.find(row => row.id === 'rouen').controllerId = 'gb';
  save.nationals.fr.fatigue = 100;
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-gb', JSON.stringify(record)), save);
    await page.reload();
    await page.getByRole('button', { name: '保存から再開', exact: true }).click();
    await page.locator('[data-dock-tab="diplomacy-tab"]').click();
    await page.locator('#diplomacy-country').selectOption('fr');
    assert.ok(await page.locator('#treaty-fields').isHidden());
    assert.ok(await page.locator('#treaty-submit').isHidden());
    await page.locator('#congress-panel > summary').tap();
    assert.match(await page.locator('#congress-war option:checked').textContent(), /多国間講和/);
    assert.match(await page.locator('#congress-offers').textContent(), /フランスからの講和提案.*割譲.*ルーアン/);
    assert.match(await page.locator('#congress-offers').textContent(), /占領と継戦負担を比較/);
    await page.getByRole('button', { name: '提示条件を読み込む' }).tap();
    assert.match(await page.locator('#congress-war option:checked').textContent(), /個別講和/);
    assert.match(await page.locator('#congress-selected').textContent(), /割譲.*ルーアン/);
    assert.ok(await page.locator('#congress-sign').isDisabled());
    await page.locator('#congress-preview').tap();
    await page.waitForFunction(() => !document.getElementById('congress-sign').disabled);
    const confirmation = new Promise(resolve => {
      page.once('dialog', async dialog => {
        const text = dialog.message();
        await dialog.accept();
        resolve(text);
      });
    });
    await page.locator('#congress-sign').tap();
    assert.match(await confirmation, /割譲.*ルーアン/);
    await page.waitForFunction(() => document.querySelector('#congress-status').textContent.includes('個別講和'));
    assert.match(await page.locator('#congress-war').textContent(), /個別講和.*スペイン/);
    await page.locator('#world-diplomacy > summary').click();
    await page.locator('#world-treaties > summary').click();
    assert.match(await page.locator('#world-treaty-list').textContent(), /割譲.*ルーアン/);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('a short scenario keeps its own treaty controls', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url);
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await page.locator('[data-dock-tab="diplomacy-tab"]').tap();
    assert.ok(await page.locator('#congress-panel').isHidden());
    assert.ok(await page.locator('#treaty-fields').isVisible());
    assert.ok(await page.locator('#treaty-submit').isVisible());
    await page.waitForFunction(() => document.getElementById('treaty-acceptance').textContent.includes('条件では拒否'));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

for (const [losingArmy, result] of [
  ['north', 'イギリス軍の勝利'],
  ['british-home', '敵軍の勝利'],
]) {
  test('phone portrait shows ' + result + ' from the current country and dismisses the battle notice', async () => {
    const artifact = await loadArtifact();
    const start = await openWorker(artifact, { mode: 'grand-gb', control: 'direct' });
    const war = start.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'fr' }, 'world-diplomatic-result');
    assert.ok(war.result.title, war.result.error);
    const opening = start.snapshot();
    const troops = new Map(opening.military.troops);
    troops.get('british-home').provinceId = troops.get('north').provinceId;
    troops.get(losingArmy).morale = 15;
    const worker = await openWorker(artifact, { mode: 'grand-gb', save: opening });
    assert.ok(worker.ready.restored);
    worker.command({ type: 'set-speed', speed: 1 });
    for (let hour = 0; hour < 4; hour++) {
      if (worker.time.paused) worker.command({ type: 'toggle-pause' });
      worker.tick();
    }
    const save = worker.snapshot();
    const [, battle] = save.military.battles[0];
    assert.deepEqual(battle.countries, ['fr', 'gb']);
    assert.equal(battle.winner, losingArmy === 'north' ? 'enemy' : 'player');
    if (losingArmy === 'british-home') {
      // A second encounter begins on the next hour without reusing the first notice.
      const savedTroops = new Map(save.military.troops);
      savedTroops.get('british-expedition').provinceId = savedTroops.get('reserve').provinceId;
    }
    const { page, errors } = await open({ width: 390, height: 844 }, true);
    try {
      await page.goto(url + '?scenario=grand&nation=gb');
      await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-gb', JSON.stringify(record)), save);
      await page.reload();
      await page.getByRole('button', { name: '保存から再開', exact: true }).click();
      const notice = page.locator('#battle-notice');
      await notice.waitFor();
      assert.match(await notice.textContent(), new RegExp(result));
      await page.locator('#battle-notice-details').tap();
      assert.equal(await page.locator('#battle-result').textContent(), result);
      assert.match(await page.locator('#battle-factors tr').first().textContent(), /7,200人.*9,200人/);
      assert.match(await page.locator('#battle-factors').textContent(), /兵種と戦場の相性×/);
      await page.getByRole('button', { name: '会戦通知を閉じる' }).tap();
      assert.ok(await notice.isHidden());
      assert.equal(await page.locator('#battle-result').textContent(), result);
      const clock = await page.locator('#hour').textContent();
      await page.getByRole('button', { name: '時間を進める', exact: true }).tap();
      await page.waitForFunction(previous => document.getElementById('hour').textContent !== previous, clock);
      if (losingArmy === 'north') {
        assert.ok(await notice.isHidden());
      } else {
        await notice.waitFor();
        assert.match(await notice.textContent(), /パリ.*会戦中/);
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

test('phone portrait explains why Bonaparte cannot take power and shows the current movement', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr' });
  const save = worker.snapshot();
  const timestamp = Date.UTC(1799, 10, 10);
  const socialDay = Math.floor(timestamp / 86400000);
  save.time.timestamp = timestamp;
  for (const state of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) state.day = socialDay;
  save.economy.lastSettledDay = socialDay;
  save.population.month = save.development.month = 1799 * 12 + 10;
  save.politics.regimeId = save.nationals.fr.regime = 'directory';
  save.politics.legitimacy = save.nationals.fr.government.legitimacy = 50;
  save.nationals.fr.credit = 80;
  save.history.events.brumaire = { country: 'fr', opened: timestamp, expires: timestamp + 14 * 86400000, choice: null };
  save.history.people.napoleon = worker.inspect('newNapoleonCareer(world.time.timestamp)');
  const movement = new Map(save.society.regions).get('paris-basin').movement;
  Object.assign(movement, { stage: 'demands', organization: 35, radicalism: 27, demand: 'food' });

  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(record)), save);
    await page.reload();
    await button('保存から再開').click();
    await page.locator('[data-module-group="country"]').click();
    await page.getByRole('dialog').getByRole('tab', { name: '国家方針' }).click();
    await button('人物・イベント').click();
    assert.ok(await button('統領政府を成立させる').isDisabled());
    assert.match(await page.locator('#strategy-events').textContent(), /28日の前線勤務/);
    assert.match(await page.locator('#strategy-people').textContent(), /前線 0日/);
    await page.locator('[data-module-group="country"]').click();
    await page.getByRole('dialog').getByRole('tab', { name: '内政・革命' }).click();
    assert.match(await page.locator('#regional-movement').textContent(), /改革要求.*食料救済/);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait opens the court roster, reads the line of succession, and dismisses a minister', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab', { name: '国家方針', exact: true }).tap();
    await page.getByRole('button', { name: '人物・イベント', exact: true }).tap();
    await page.getByRole('heading', { name: '政府人事と王朝', exact: true }).waitFor();
    assert.match(await page.locator('#strategy-court').textContent(), /ルイ16世.*ブルボン家.*継承順位/);
    await page.getByText('人物名簿・経歴', { exact: true }).tap();
    assert.ok(await page.locator('#strategy-person-dossiers').getByText('ジャック・ネッケル', { exact: true }).isVisible());
    await page.getByText('人物名簿・経歴', { exact: true }).tap();
    await page.locator('#strategy-people-order').selectOption({ label: 'ジャック・ネッケルを財務大臣から解任' });
    await page.locator('#strategy-people-execute').tap();
    await page.waitForFunction(() => document.querySelector('#strategy-people-result')?.textContent.includes('解任しました'));
    assert.doesNotMatch(await page.locator('#strategy-court').textContent(), /財務大臣/);
    const width = await page.locator('#strategy-people-order').evaluate(node => node.getBoundingClientRect().right);
    assert.ok(width <= 390);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait separates learned technology from local deployment and shows material costs', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-gb' });
  const save = worker.snapshot();
  save.development.nations.gb.completed.cadastre = save.time.timestamp;
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-gb', JSON.stringify(record)), save);
    await page.reload();
    await button('保存から再開').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab', { name: '国家方針', exact: true }).tap();
    await button('技術・制度').tap();
    await page.locator('#technology-choice').selectOption('cadastre');
    await page.locator('#technology-province').selectOption('london');
    assert.match(await page.locator('#technology-quote').textContent(), /毎月.*リーヴル.*建設資材.*普及率 0%/);
    assert.equal(await page.locator('#strategy-development-list').getByText('1789年に研究完了', { exact: true }).count(), 1);
    await button('普及を開始').tap();
    await page.waitForFunction(() => document.querySelector('#technology-projects')?.textContent.includes('ロンドン'));
    assert.match(await page.locator('#technology-projects').textContent(), /ロンドン.*0%/);
    await page.locator('#technology-projects').getByRole('button', { name: '一時停止' }).tap();
    await page.waitForFunction(() => document.querySelector('#technology-projects')?.textContent.includes('実施中 0'));
    const width = await page.locator('#technology-province').evaluate(node => node.getBoundingClientRect().right);
    assert.ok(width <= 390);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait displays a national route and enacts its historical decision', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', control: 'direct' });
  const save = worker.snapshot();
  const stamp = Date.UTC(1794, 5, 12);
  const day = Math.floor(stamp / 86400000);
  save.time.timestamp = stamp;
  for (const state of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) state.day = day;
  save.economy.lastSettledDay = day;
  for (const context of Object.values(save.nationalContexts)) {
    context.society.day = day;
    context.economy.lastSettledDay = day;
  }
  save.population.month = save.development.month = 1794 * 12 + 5;
  save.nationals.fr.government.legitimacy = save.politics.legitimacy = 75;
  save.history.events.estates = { country: 'fr', opened: Date.UTC(1789, 4, 5), expires: Date.UTC(1789, 5, 1),
    choice: 'assembly', resolvedAt: Date.UTC(1789, 4, 9) };
  save.history.events['fr-settlement'] = { country: 'fr', opened: stamp, expires: stamp + 90 * 86400000, choice: null };

  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(record)), save);
    await page.reload();
    await button('保存から再開').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab', { name: '国家方針', exact: true }).tap();
    assert.match(await page.locator('#national-programme').textContent(), /大陸の同盟と国民軍.*法典と商業による安定.*憲政と地方協約/s);
    await button('進路の選択肢を開く').tap();
    const autonomy = button('リヨンとトゥールの地方自治を認める');
    assert.match(await autonomy.locator('..').textContent(), /費用 12,000 リーヴル/);
    await autonomy.tap();
    await page.waitForFunction(() => document.querySelector('#strategy-feedback')?.textContent.includes('革命の制度'));
    await button('方針ツリー').tap();
    assert.match(await page.locator('#national-programme-summary').textContent(), /採択済み.*憲政と地方協約/);
    assert.match(await page.locator('#national-programme-routes article[data-active="true"]').textContent(), /地方協約の更新と代表制/);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phone portrait finds the Cape and operates its colonial market on the expanded atlas', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=nl');
    await button('作戦を立てる').tap();
    await page.locator('#region-picker').selectOption('survey-1');
    assert.equal(await page.locator('#region-picker option:checked').textContent(), 'ナイル・喜望峰');
    await button('検索').tap();
    await page.locator('#map-search-query').fill('ケープタウン');
    await page.locator('#map-search-results').getByRole('button', { name: /ケープタウン/ }).tap();
    assert.ok(await page.locator('canvas').first().isVisible());
    await page.locator('[data-module-group="military"]').tap();
    await page.getByRole('tab', { name: '海軍・通商', exact: true }).tap();
    await button('海外領・船団').tap();
    await page.locator('#colony-region').selectOption('cape-administration');
    assert.match(await page.locator('#colony-local').textContent(), /通商独占.*現地国庫.*穀物備蓄.*独立要求/);
    await button('現地市場を開放').tap();
    await page.waitForFunction(() => document.querySelector('#colony-local')?.textContent.includes('現地市場を開放中'));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('portrait campaign compares world records, filters the chronicle and enacts a cabinet policy', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await button('作戦を立てる').tap();
    await page.locator('#open-world').tap();
    assert.match(await page.locator('#world-overview').textContent(), /国家目標.*建設計画/);
    await button('世界統計').tap();
    await page.locator('#world-metric').selectOption('debt');
    await page.waitForFunction(() => document.getElementById('world-metric-title').textContent === '国家債務');
    const britain = page.locator('#world-ranks tr').filter({ hasText: 'イギリス' });
    assert.match(await britain.textContent(), /未確認/);
    await page.locator('#world-metric').selectOption('annualBalance');
    await page.waitForFunction(() => document.querySelector('#world-ranking-method').textContent.includes('暦年の決済累計'));
    await page.locator('#world-metric').selectOption('debt');
    await page.locator('#world-country').selectOption('gb');
    await page.waitForFunction(() => document.querySelector('#world-series-label').textContent.includes('イギリス'));
    assert.match(await page.locator('#world-series-note').textContent(), /観測値がまだありません/);
    await page.getByRole('button', { name: /外交調査を依頼/ }).tap();
    await page.waitForFunction(() => document.querySelector('#world-intelligence-feedback').textContent.includes('調査中'));
    await button('年表').tap();
    await page.locator('#world-event-category').selectOption('borders');
    await page.locator('#world-event-year').selectOption('1789');
    await page.locator('#world-event-country').check();
    assert.ok(await page.locator('#world-newer').isDisabled());
    await button('政策を選ぶ').tap();
    await page.locator('#cabinet-axis').selectOption('investment');
    await button('救済を優先').tap();
    await page.waitForFunction(() => document.querySelector('#cabinet-feedback').textContent.includes('移行を開始しました'));
    assert.match(await page.locator('#cabinet-choices').textContent(), /救済を優先（採択済み）.*導入中 0 \/ 30日/s);
    assert.ok(await page.locator('#world-dialog').evaluate(node => node.getBoundingClientRect().right <= 390));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('portrait displays a multidimensional review in an ended grand campaign', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', atlas: 'expanded', control: 'direct' });
  worker.inspect(`world.time.timestamp = world.end - HOUR_MS;
    const endDay = Math.floor(world.time.timestamp / (24 * HOUR_MS));
    const date = new Date(world.time.timestamp);
    world.population.month = world.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
    for (const state of [world.history, world.society, world.diplomacy, world.maritime, world.relations, world.land]) state.day = endDay;
    world.economy.lastSettledDay = endDay;
    for (const context of Object.values(world.nationalContexts)) context.society.day = context.economy.lastSettledDay = endDay;`);
  worker.command({ type: 'toggle-pause' });
  worker.tick();
  const save = worker.snapshot();
  assert.ok(save.time.ended);
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(record)), save);
    await page.reload();
    await page.getByRole('button', { name: '保存から再開', exact: true }).tap();
    const assessment = page.locator('#campaign-assessment');
    await assessment.waitFor();
    assert.match(await assessment.textContent(), /終局評価.*比重.*財政健全性.*生活水準.*国家目標/s);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('portrait world statistics show a historical map and open ledger-backed reports', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', atlas: 'expanded', control: 'direct' });
  worker.command({ type: 'set-speed', speed: 2400 });
  worker.command({ type: 'toggle-pause' });
  for (let index = 0; index < 5 && worker.time.timestamp < Date.UTC(1789, 1, 4); index++) {
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  const save = worker.snapshot();
  assert.ok(save.nationals.fr.monthlyFinance.length >= 2);
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(record)), save);
    await page.reload();
    await button('保存から再開').tap();
    await page.locator('#open-world').tap();
    await button('世界統計').tap();
    await page.locator('#world-metric').selectOption('population');
    await page.locator('#world-metric-year').selectOption(String(Date.UTC(1789, 0, 1)));
    await page.locator('#world-map-detail summary').tap();
    await page.waitForFunction(() => document.querySelector('#world-metric-map-note').textContent.includes('橙の輪郭'));
    assert.match(await page.locator('#world-metric-map').getAttribute('aria-label'), /人口分布/);
    assert.ok(await page.locator('#world-metric-map').evaluate(canvas => {
      const context = canvas.getContext('2d');
      return context.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0);
    }));
    await button('報告書').tap();
    await page.waitForFunction(() => document.querySelector('#world-report-content').textContent.includes('前月との日次収支'));
    await page.locator('#world-report-kind').selectOption('economy');
    await page.waitForFunction(() => document.querySelector('#world-report-content').textContent.includes('工業純生産'));
    assert.match(await page.locator('#world-report-content').textContent(), /実質生産.*穀物生産.*貿易収支/s);
    await page.locator('#world-country').selectOption('gb');
    await page.waitForFunction(() => document.querySelector('#world-report-status').textContent.includes('自国または観戦'));
    assert.equal((await page.locator('#world-report-content').textContent()).trim(), '');
    assert.ok(await page.locator('#world-dialog').evaluate(node => node.getBoundingClientRect().right <= 390));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('portrait audio is opt-in and plays local MP3, changes tracks, shows credits and persists settings', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const downloads = [];
  page.on('request', request => { if (request.url().includes('/assets/audio/')) downloads.push(request.url()); });
  try {
    await page.addInitScript(() => {
      const NativeAudio = window.Audio;
      window.testAudio = [];
      window.Audio = function (...args) {
        const element = new NativeAudio(...args);
        window.testAudio.push(element);
        return element;
      };
    });
    await page.goto(url);
    const campaign = page.locator('#campaign-dialog');
    await campaign.getByRole('button', { name: 'サウンド', exact: true }).tap();
    const audio = page.getByRole('dialog', { name: 'サウンド', exact: true });
    assert.deepEqual(downloads, []);
    assert.equal(await page.evaluate(() => window.testAudio.length), 0);
    await audio.getByRole('button', { name: '音声を有効にする' }).tap();
    await page.waitForFunction(() => window.testAudio.some(element => element.currentTime > .03 && !element.paused));
    const first = await page.locator('#audio-now-playing').textContent();
    assert.match(first, /フィガロ/);
    assert.ok(downloads.every(path => path.startsWith(url + 'assets/audio/music/')));
    await audio.getByRole('button', { name: '次の曲' }).tap();
    await page.waitForFunction(() => document.querySelector('#audio-now-playing').textContent.includes('第40番'));
    await audio.getByRole('button', { name: '前の曲' }).tap();
    await page.waitForFunction(() => document.querySelector('#audio-now-playing').textContent.includes('フィガロ'));
    await audio.getByRole('button', { name: '一時停止', exact: true }).tap();
    assert.ok(await page.evaluate(() => window.testAudio.every(element => element.paused)));
    await audio.getByRole('button', { name: '再生', exact: true }).tap();
    await page.waitForFunction(() => window.testAudio.some(element => !element.paused));
    await page.locator('#audio-library-details summary').tap();
    const firstRow = page.locator('#audio-library li').first();
    await firstRow.waitFor();
    assert.equal(await page.locator('#audio-library li').count(), 22);
    assert.match(await firstRow.textContent(), /Musopen Symphony.*CC0-1.0/s);
    await firstRow.getByRole('button', { name: /お気に入り/ }).tap();
    await firstRow.getByRole('button', { name: '再生から除外' }).tap();
    await audio.getByRole('slider', { name: 'マスター' }).fill('42');
    await audio.getByRole('checkbox', { name: '完全ミュート' }).check();
    assert.ok(await page.evaluate(() => window.testAudio.every(element => element.paused)));
    assert.ok(await audio.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.width <= 390 && rect.height <= 844 && node.scrollWidth <= rect.width;
    }));
    const count = downloads.length;
    await page.reload();
    await campaign.getByRole('button', { name: 'サウンド', exact: true }).tap();
    assert.equal(await audio.getByRole('slider', { name: 'マスター' }).inputValue(), '42');
    assert.ok(await audio.getByRole('checkbox', { name: '完全ミュート' }).isChecked());
    await page.locator('#audio-library-details summary').tap();
    assert.equal(await firstRow.getByRole('button', { name: /お気に入り/ }).getAttribute('aria-pressed'), 'true');
    assert.equal(await firstRow.getByRole('button', { name: '再生対象に戻す' }).getAttribute('aria-pressed'), 'true');
    assert.equal(downloads.length, count);
    await audio.getByRole('button', { name: 'サウンドを閉じる' }).tap();
    await campaign.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    assert.equal(await page.locator('#date').textContent(), '1792年4月20日');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('unavailable music files fall back to another local track and normal play continues', async () => {
  const { page, errors } = await open({ width: 1280, height: 800 });
  try {
    await page.route('**/assets/audio/music/figaro.mp3', route => route.fulfill({ status: 404 }));
    await page.goto(url + '?scenario=grand&control=spectator');
    await page.locator('#campaign-dialog [data-open-audio]').click();
    await page.getByRole('button', { name: '音声を有効にする' }).click();
    await page.waitForFunction(() => document.querySelector('#audio-now-playing').textContent.includes('第40番'));
    await page.getByRole('button', { name: 'サウンドを閉じる' }).click();
    await page.getByRole('button', { name: '作戦を立てる' }).click();
    assert.ok(await page.getByRole('button', { name: '時間を進める' }).isVisible());
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('browser audio starts ambience lazily and follows the document visibility setting', async () => {
  const { page, errors } = await open({ width: 768, height: 1024 }, true);
  try {
    await page.addInitScript(() => {
      const original = AudioContext.prototype.decodeAudioData;
      window.decodedClips = 0;
      AudioContext.prototype.decodeAudioData = async function (buffer) {
        const decoded = await original.call(this, buffer);
        window.decodedClips++;
        return decoded;
      };
      const AudioElement = window.Audio;
      window.testAudio = [];
      window.Audio = function () {
        const element = new AudioElement();
        window.testAudio.push(element);
        return element;
      };
    });
    await page.goto(url);
    await page.locator('#campaign-dialog [data-open-audio]').tap();
    const audio = page.getByRole('dialog', { name: 'サウンド', exact: true });
    await audio.getByRole('button', { name: '音声を有効にする' }).tap();
    await page.waitForFunction(() => window.testAudio.some(element => !element.paused && element.currentTime > .03));
    assert.equal(await page.evaluate(() => window.decodedClips), 0);
    const ambient = page.waitForResponse('**/assets/audio/ambience/court.mp3');
    await audio.getByRole('checkbox', { name: '環境音を流す' }).check();
    assert.ok((await ambient).ok());
    await page.waitForFunction(() => window.decodedClips === 1);
    const changeVisibility = hidden => page.evaluate(value => {
      Object.defineProperty(document, 'hidden', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await changeVisibility(true);
    await page.waitForFunction(() => window.testAudio.every(element => element.paused));
    await changeVisibility(false);
    await page.waitForFunction(() => window.testAudio.some(element => !element.paused));
    await audio.getByRole('button', { name: 'サウンドを閉じる' }).tap();
    const press = page.waitForResponse('**/assets/audio/effects/press.mp3');
    await page.getByRole('button', { name: '作戦を立てる' }).tap();
    assert.ok((await press).ok());
    await page.waitForFunction(() => window.decodedClips >= 2);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('throttled portrait stops hidden canvas work and restores a save after a connection drop', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const button = name => page.getByRole('button', { name, exact: true });
  const cdp = await page.context().newCDPSession(page);
  const clocks = () => page.evaluate(() => ['date', 'hour'].map(id => document.getElementById(id).textContent).join(' '));
  const paintCount = () => page.evaluate(() => window.atlasPaints);
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Performance.enable');
    await page.addInitScript(() => {
      window.atlasPaints = 0;
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (...args) {
        if (this.canvas.id === 'map') window.atlasPaints++;
        return draw.apply(this, args);
      };
    });
    await page.goto(url + '?scenario=grand&nation=gb');
    await button('作戦を立てる').tap();
    await page.waitForFunction(() => window.atlasPaints > 0);
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab', { name: '財政・徴兵', exact: true }).tap();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const hiddenPaints = await paintCount();
    const opening = await clocks();
    await page.context().setOffline(true);
    await page.locator('#portrait-speed').selectOption('240');
    await button('時間を進める').tap();
    await page.waitForFunction(previous => ['date', 'hour'].map(id => document.getElementById(id).textContent).join(' ') !== previous, opening);
    assert.equal(await paintCount(), hiddenPaints);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await button('時間を進める').waitFor();
    const paused = await clocks();
    const saved = await page.waitForFunction(() => new Promise(resolve => {
      const request = indexedDB.open('revolution-and-empire', 1);
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const db = request.result;
        const data = db.transaction('saves').objectStore('saves').get('grand-gb:auto');
        data.onerror = () => { db.close(); resolve(false); };
        data.onsuccess = () => {
          const save = data.result;
          db.close();
          resolve(save ? { date: save.time.timestamp, paused: save.time.paused, bytes: JSON.stringify(save).length } : false);
        };
      };
    }));
    assert.equal((await saved.jsonValue()).paused, true);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.locator('[data-dock-tab="map-tab"]').tap();
    await page.waitForFunction(count => window.atlasPaints > count, hiddenPaints);
    assert.equal(await clocks(), paused);
    await page.context().setOffline(false);
    const storage = await saved.jsonValue();
    const canvas = await page.locator('#map').evaluate(node => ({ width: node.width, height: node.height }));
    const { metrics } = await cdp.send('Performance.getMetrics');
    const measure = name => metrics.find(row => row.name === name)?.value;
    assert.ok(measure('JSHeapUsedSize') > 0);
    await page.reload();
    await page.locator('#save-slot').selectOption('auto');
    await button('保存から再開').tap();
    await page.waitForFunction(() => document.getElementById('campaign-dialog')?.open === false &&
      Boolean(document.getElementById('date')?.dateTime));
    assert.equal(await clocks(), paused);
    assert.deepEqual(errors, []);
    console.log('Phase 28 mobile ' + JSON.stringify({
      viewport: '390x844', cpuThrottle: 4, canvas, jsHeapBytes: measure('JSHeapUsedSize'),
      paintsWhileHidden: 0, resumedTimestamp: storage.date, saveCharacters: storage.bytes,
    }));
  } finally {
    await page.close();
  }
});

test('phase29 portrait opens a saved dispatch, closes it, then applies the decision once', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', atlas: 'expanded', control: 'direct' });
  const save = worker.snapshot();
  const at = Date.UTC(1789, 4, 5);
  save.time.timestamp = at;
  save.population.month = save.development.month = 1789 * 12 + 4;
  save.history.events.estates = { country: 'fr', opened: at, expires: at + 14 * 86400000, choice: null };
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(record => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(record)), save);
    await page.reload();
    await page.getByRole('button', { name: '保存から再開', exact: true }).tap();
    const dispatch = page.locator('#history-dispatch');
    assert.ok(await dispatch.isHidden());
    const inbox = page.locator('#open-history-dispatch');
    await inbox.tap();
    await dispatch.getByRole('heading', { name: '三部会と財政危機' }).waitFor();
    assert.equal(await page.locator('#current-country-flag').getAttribute('data-flag'), 'fr-white');
    await dispatch.getByRole('button', { name: '官報を閉じる' }).tap();
    assert.ok(await dispatch.isHidden());
    await inbox.tap();
    await dispatch.getByRole('button', { name: '国民議会と立憲改革', exact: true }).tap();
    await dispatch.waitFor({ state: 'hidden' });
    assert.ok(await inbox.isHidden());
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab', { name: '政治', exact: true }).tap();
    assert.match(await page.locator('#pol-identity').textContent(), /フランス人の王.*立憲王政/);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phase29 portrait filters colonial construction, sends a batch and suspends a project', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    const fromProvince = page.locator('#build-at-province');
    if (!await fromProvince.isVisible()) await page.locator('#fold-detail').tap();
    await fromProvince.tap();
    await page.locator('#construction-continent').selectOption('North America');
    await page.locator('#construction-jurisdiction').selectOption('colony');
    await page.locator('#construction-kind').selectOption('farm');
    await page.locator('#construction-province').selectOption('halifax');
    assert.match(await page.locator('#construction-cost').textContent(), /輸送費/);
    await page.locator('#construction-stage').tap();
    await page.locator('#construction-province').selectOption('quebec');
    await page.locator('#construction-stage').tap();
    await page.locator('#construction-submit-draft').tap();
    await page.waitForFunction(() => document.querySelector('#construction-feedback').textContent.includes('2件に着工'));
    const project = page.locator('#construction-projects li').filter({ hasText: 'ハリファクス' });
    await project.getByRole('button', { name: /を中断/ }).tap();
    await project.getByRole('button', { name: /を再開/ }).waitFor();
    assert.match(await project.textContent(), /発注者が中断中/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phase30 portrait loads the Estates illustration when the bulletin opens', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', atlas: 'expanded', control: 'direct' });
  const save = worker.snapshot();
  const at = Date.UTC(1789, 4, 5);
  save.time.timestamp = at;
  save.population.month = save.development.month = 1789 * 12 + 4;
  save.history.events.estates = { country: 'fr', opened: at, expires: at + 14 * 86400000, choice: null };
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const art = [];
  page.on('request', request => {
    if (request.url().includes('/assets/art/')) art.push(new URL(request.url()).pathname);
  });
  try {
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(value => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(value)), save);
    assert.ok(!art.some(name => name.endsWith('tennis-court.webp')));
    await page.reload();
    await page.getByRole('button', { name: '保存から再開', exact: true }).tap();
    assert.ok(!art.some(name => name.endsWith('tennis-court.webp')));
    await page.locator('#open-history-dispatch').tap();
    const frame = page.locator('#history-dispatch-art');
    await frame.locator('img').evaluate(image => image.decode());
    assert.match(await frame.textContent(), /球戯場の誓い.*ダヴィッド/s);
    assert.match(await frame.locator('a').getAttribute('href'), /^https:\/\/commons\.wikimedia\.org\//);
    assert.ok(art.some(name => name.endsWith('tennis-court.webp')));
    assert.ok(new Set(art).size < 8);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phase30 world news filters people and preserves read status with a missing portrait', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', atlas: 'expanded', control: 'direct' });
  worker.inspect(`
    worldDecision(world, 'person-appointed', ['fr'], 'ロベスピエールを任命。', { people: ['robespierre'], action: 'appoint' });
    worldDecision(world, 'ruler-changed', ['gb'], 'ジョージ3世の即位を公表。', { people: ['george-iii'] });
    worldDecision(world, 'person-appointed', ['gb'], '閲覧できない内閣人事。', { people: ['pitt'], action: 'appoint' });
  `);
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const resume = async () => {
    await Promise.all([
      page.waitForEvent('domcontentloaded'),
      page.getByRole('button', { name: '保存から再開', exact: true }).tap(),
    ]);
    await page.locator('#load-status').waitFor({ state: 'hidden' });
  };
  const useNews = async () => {
    await page.locator('#open-notifications').tap();
    await page.locator('#open-world-news').tap();
    await page.locator('#news-category').selectOption('person');
  };
  try {
    await page.route('**/assets/art/robespierre.webp', route => route.abort());
    await page.goto(url + '?scenario=grand&nation=fr');
    await page.evaluate(value => localStorage.setItem('revolution-and-empire:save:grand-fr', JSON.stringify(value)), worker.snapshot());
    await page.reload();
    await resume();
    await useNews();
    assert.equal(await page.locator('#news-items li').count(), 2);
    await page.locator('#news-scope').selectOption('local');
    assert.equal(await page.locator('#news-items li').count(), 1);
    const article = page.locator('#news-items button');
    assert.match(await article.textContent(), /未読/);
    await article.tap();
    await page.locator('#news-art [role=img]').waitFor();
    assert.match(await page.locator('#news-copy').textContent(), /ロベスピエールを任命/);
    await page.reload();
    await resume();
    await useNews();
    assert.equal(await page.locator('#news-items li').count(), 1);
    assert.doesNotMatch(await article.textContent(), /未読/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phase31 portrait signs and reloads the Iberian federation with separate sovereignty', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-es', atlas: 'expanded', control: 'direct' });
  worker.inspect(`
    world.time.timestamp = Date.UTC(1793, 0, 1);
    world.development.month = developmentMonth(world.time.timestamp);
    world.population.month = populationMonth(world.time.timestamp);
    world.relations.day = worldDay(world.time.timestamp);
    Object.assign(bilateral(world,'es','pt'), { alliance: true, opinion: 95 });
    Object.assign(bilateral(world,'es','gb'), { opinion: 85 });
    synchronizeRelations(world);
  `);
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  const openFormation = async () => {
    await page.locator('[data-dock-tab="diplomacy-tab"]').tap();
    await page.locator('#state-formation-panel summary').tap();
    await page.locator('#state-formation-plan option[value="iberian-union"]').waitFor({ state: 'attached' });
  };
  const resume = async () => {
    await Promise.all([page.waitForEvent('domcontentloaded'),
      page.getByRole('button', { name: '保存から再開', exact: true }).tap()]);
    await page.locator('#load-status').waitFor({ state: 'hidden' });
  };
  try {
    await page.goto(url + '?scenario=grand&nation=es');
    await page.evaluate(save => localStorage.setItem('revolution-and-empire:save:grand-es', JSON.stringify(save)), worker.snapshot());
    await page.reload();
    await resume();
    await openFormation();
    await page.locator('#state-formation-check').tap();
    const feedback = page.locator('#state-formation-feedback');
    await page.waitForFunction(() => document.querySelector('#state-formation-feedback').textContent.includes('13,250'));
    assert.match(await page.locator('#state-formation-conditions').textContent(), /リスボン.*ポルトガル.*第三国承認/s);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#state-formation-sign').tap();
    await page.waitForFunction(() => document.querySelector('#current-country-flag').dataset.flag === 'iberian-federal-if');
    assert.match(await feedback.textContent(), /イベリア連合が成立/);
    assert.match(await page.locator('#state-formation-agreements').textContent(), /ポルトガル.*承認/s);

    await page.locator('[data-module-group="menu"]').tap();
    await page.locator('#portrait-campaign').tap();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#campaign-save').tap();
    await page.waitForFunction(() => document.querySelector('#campaign-message').textContent.includes('保存しました'));
    await page.reload();
    await resume();
    assert.equal(await page.locator('#current-country-flag').getAttribute('data-flag'), 'iberian-federal-if');
    await openFormation();
    await page.locator('#state-formation-agreements').getByRole('button', { name: '協定を離脱' }).tap();
    await page.waitForFunction(() => !document.querySelector('#state-formation-sign').disabled);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#state-formation-sign').tap();
    await page.waitForFunction(() => document.querySelector('#current-country-flag').dataset.flag === 'monogram');
    assert.match(await feedback.textContent(), /協定を終了/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phase32 portrait opens Westminster, votes in both houses, and receives a supply act', async () => {
  const { page, errors } = await open({ width:390,height:844 },true);
  try {
    await page.goto(url+'?scenario=grand&nation=gb');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.locator('#politics-tab').tap();
    await page.locator('#realm-council-panel summary').first().tap();
    await page.getByRole('heading',{ name:'ウェストミンスター議会' }).waitFor();
    assert.match(await page.locator('#realm-councils').textContent(),/庶民院.*トーリー.*ホイッグ.*貴族院/s);
    await page.locator('#realm-councils').getByRole('button',{ name:'国防歳出法',exact:true }).tap();
    await page.locator('#realm-council-sign').waitFor();
    assert.match(await page.locator('#realm-council-conditions').textContent(),/庶民院.*貴族院.*裁可/s);
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#realm-council-sign').tap();
    await page.waitForFunction(()=>document.querySelector('#realm-council-feedback').textContent.includes('国防歳出法が成立'));
    assert.match(await page.locator('#realm-councils').textContent(),/国防歳出法　期限/);
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

test('phase32 portrait separates the electoral colleges from the Habsburg territorial diets', async () => {
  const { page, errors } = await open({ width:390,height:844 },true);
  try {
    await page.goto(url+'?scenario=grand&nation=at');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.locator('#politics-tab').tap();
    await page.locator('#realm-council-panel summary').first().tap();
    await page.getByRole('heading',{ name:'神聖ローマ帝国議会' }).waitFor();
    await page.getByText('選帝侯と管区',{ exact:true }).tap();
    assert.match(await page.locator('#realm-councils').textContent(),/ブランデンブルク選帝侯.*ハンガリー議会.*ボヘミア等族議会/s);
    await page.locator('#realm-councils').getByRole('button',{ name:'ハンガリー議会 · 等族の自治と特権を確認',exact:true }).tap();
    await page.locator('#realm-council-sign').waitFor();
    assert.match(await page.locator('#realm-council-conditions').textContent(),/地方等族の支持/);
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#realm-council-sign').tap();
    await page.waitForFunction(()=>document.querySelector('#realm-council-feedback').textContent.includes('ハンガリー議会'));
    assert.match(await page.locator('#realm-councils').textContent(),/ハンガリー議会.*自治協約/s);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

test('phase33 phone portrait files and withdraws a statute from the legislative agenda', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.locator('#politics-tab').tap();
    await page.locator('#pol-statutes > summary').tap();
    const filter = page.locator('#pol-statute-family');
    await page.waitForFunction(() => document.querySelector('#pol-statute-family').options.length === 24);
    await filter.selectOption('army');
    await page.locator('#pol-statute-laws').getByText('常設参謀部', { exact: true }).waitFor();
    assert.equal(await page.locator('#pol-statute-laws').getByRole('button', { name:'提出 · 常設参謀部' }).isDisabled(), true);
    await filter.selectOption('tax');
    const section = page.locator('#pol-statute-laws');
    assert.match(await section.textContent(), /庶民院.*貴族院/s);
    await section.getByRole('button', { name: '提出 · 身分別の免税特権を縮小' }).tap();
    await page.waitForFunction(() => document.querySelector('#pol-statute-agenda').textContent.includes('審議中'));
    await page.getByRole('button', { name:'法案を取り下げる' }).tap();
    await page.waitForFunction(() => document.querySelector('#pol-statute-archive').textContent.includes('撤回'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('phase34 portrait filters, zooms, and starts a real national focus', async () => {
  const { page, errors } = await open({ width:390,height:844 },true);
  try {
    await page.goto(url+'?scenario=grand&nation=gb');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab',{name:'国家方針',exact:true}).tap();
    await page.locator('#focus-campaign > summary').tap();
    await page.locator('#focus-graph').getByRole('button',{name:/両院に国防歳出法/}).waitFor();
    await page.locator('#focus-category').selectOption('politics');
    await page.locator('#focus-search').fill('国防歳出法');
    await page.getByRole('button',{name:'方針を拡大'}).tap();
    const cell=page.getByRole('button',{name:/両院に国防歳出法/});
    await cell.tap();
    await page.locator('#focus-description').getByText(/準備21日/).waitFor();
    await page.getByRole('button',{name:'方針を採択',exact:true}).tap();
    await page.waitForFunction(()=>document.querySelector('#focus-running').textContent.includes('執行まで21日'));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('button',{name:'方針を停止',exact:true}).tap();
    await page.waitForFunction(()=>document.querySelector('#focus-running').textContent.includes('実行中の方針はありません'));
    assert.deepEqual(errors,[]);
  } finally {
    await page.close();
  }
});

for (const [device, viewport, touch] of [
  ['desktop', { width: 1440, height: 900 }, false],
  ['phone', { width: 390, height: 844 }, true],
  ['android-size', { width: 412, height: 915 }, true],
  ['tablet', { width: 820, height: 1180 }, true],
]) {
  test(`phase38 ${device} has one focus adoption interface in the shared campaign`, async () => {
    const { page, errors } = await open(viewport, touch);
    try {
      await page.goto(url + '?scenario=grand&nation=fr');
      await page.locator('#campaign-start').click();
      if (touch) await page.locator('[data-module-group="country"]').tap();
      await page.getByRole('tab', { name: '国家方針', exact: true }).click();
      assert.equal(await page.locator('#legacy-focus-actions button').count(), 0);
      assert.equal(await page.locator('#strategy-focus-start').isVisible(), false);
      assert.equal(await page.locator('#legacy-focus-record').isVisible(), false);
      await page.locator('#focus-campaign > summary').click();
      await page.locator('#focus-search').fill('宮廷費を再配分');
      await page.getByRole('button', { name: /宮廷費を再配分/ }).click();
      const adopt = page.getByRole('button', { name: '方針を採択', exact: true });
      assert.equal(await adopt.count(), 1);
      const button = await adopt.boundingBox();
      assert.ok(button.width >= 44 && button.height >= 44);
      await adopt.click();
      await page.waitForFunction(() => document.querySelector('#focus-running').textContent.includes('執行まで21日'));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const output = process.env.PHASE39_SCREENSHOTS ?? process.env.PHASE38_SCREENSHOTS;
      if (output) {
        await mkdir(output, { recursive: true });
        await page.locator('#focus-campaign > summary').scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(output, `${device}.png`), animations: 'disabled' });
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}

test('phase39 desktop follows filtered prerequisite lines and pans, zooms and navigates the minimap', async () => {
  const { page, errors } = await open({width:1440,height:900});
  try {
    await page.goto(url+'?scenario=grand&nation=fr');
    await page.locator('#campaign-start').click();
    await page.getByRole('tab',{name:'国家方針',exact:true}).click();
    await page.locator('#focus-campaign > summary').click();
    const stage = page.locator('#focus-viewport');
    const graph = page.locator('#focus-graph');
    const search = page.locator('#focus-search');
    await graph.getByRole('button',{name:/統領の国務院/}).waitFor();
    await page.getByRole('button',{name:'全体表示',exact:true}).click();
    assert.ok(await stage.evaluate(el=>el.scrollWidth <= el.clientWidth+2 && el.scrollHeight <= el.clientHeight+2));
    await search.fill('統領の国務院');
    const office = graph.getByRole('button',{name:/統領の国務院/});
    await office.click();
    const inspector = page.locator('#focus-description');
    await inspector.getByText('いずれか1つが必要（OR）',{exact:true}).waitFor();
    assert.equal(await graph.locator('[data-context]').count(),2);
    assert.ok(await graph.getByRole('button',{name:/ボナパルトに指揮権/}).isVisible());
    assert.ok(await page.locator('#focus-edges').evaluate(el => el.getContext('2d')
      .getImageData(0,0,el.width,el.height).data.some((value,index)=>index%4===3 && value!==0)));
    await page.locator('#focus-zoom-in').click();
    await page.locator('#focus-zoom-in').click();
    const frame = await stage.boundingBox();
    const graphScale = async () => Number.parseFloat((await page.locator('#focus-zoom-level').textContent()));
    const before = await graphScale();
    await page.mouse.move(frame.x+frame.width/2,frame.y+120);
    await page.mouse.wheel(0,-100);
    await page.waitForFunction(old => Number.parseFloat(document.getElementById('focus-zoom-level').textContent) > old,before);
    await search.fill('');
    await page.waitForFunction(() => {
      const el = document.getElementById('focus-viewport');
      return el.scrollWidth > el.clientWidth + 90;
    });
    await stage.scrollIntoViewIfNeeded();
    const area = await stage.boundingBox();
    await stage.evaluate(el=>el.scrollTo(0,0));
    await page.mouse.move(area.x+area.width*.6,area.y+18);
    await page.mouse.down();
    await page.mouse.move(area.x+area.width*.6-90,area.y+18,{steps:7});
    await page.mouse.up();
    assert.ok(await stage.evaluate(el=>el.scrollLeft > 40));
    const mini = page.locator('#focus-minimap');
    await mini.click({position:{x:94,y:58}});
    assert.ok(await stage.evaluate(el=>el.scrollTop > 0));
    await page.getByRole('button',{name:'選択位置へ',exact:true}).click();
    const card = await office.boundingBox();
    const viewport = await stage.boundingBox();
    assert.ok(card.x < viewport.x+viewport.width && card.x+card.width > viewport.x);
    await search.fill('統領の国務院');
    await office.click();
    if (process.env.PHASE39_SCREENSHOTS) {
      await mkdir(process.env.PHASE39_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:join(process.env.PHASE39_SCREENSHOTS,'desktop-dependencies.png'),animations:'disabled'});
    }
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

test('phase39 portrait pinches the chart and follows an alternative prerequisite without exposing another adoption button', async () => {
  const { page, errors } = await open({width:390,height:844},true);
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.goto(url+'?scenario=grand&nation=fr');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab',{name:'国家方針',exact:true}).tap();
    await page.locator('#focus-campaign > summary').tap();
    const stage = page.locator('#focus-viewport');
    const graph = page.locator('#focus-graph');
    await graph.getByRole('button',{name:/統領の国務院/}).waitFor();
    await page.getByRole('button',{name:'全体表示',exact:true}).tap();
    await stage.scrollIntoViewIfNeeded();
    const b = await stage.boundingBox();
    const zoom = await page.locator('#focus-zoom-level').textContent();
    const y = Math.min(700,b.y+80);
    const touch = (type,points) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,id])=>({x,y,id}))});
    await touch('touchStart',[[b.x+110,1],[b.x+185,2]]);
    await touch('touchMove',[[b.x+48,1],[b.x+256,2]]);
    await touch('touchEnd',[]);
    await page.waitForFunction(before => Number.parseFloat(document.getElementById('focus-zoom-level').textContent)>Number.parseFloat(before),zoom);
    await page.locator('#focus-search').fill('統領の国務院');
    await graph.getByRole('button',{name:/統領の国務院/}).tap();
    await page.getByRole('button',{name:'詳細へ',exact:true}).tap();
    const inspector = page.locator('#focus-description');
    await inspector.getByText('いずれか1つが必要（OR）',{exact:true}).waitFor();
    const prerequisite = inspector.getByRole('button',{name:/選択前提.*ボナパルトに指揮権/});
    await prerequisite.tap();
    await inspector.getByRole('heading',{name:'ボナパルトに指揮権を与える'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'方針を採択',exact:true}).count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if (process.env.PHASE39_SCREENSHOTS) {
      await mkdir(process.env.PHASE39_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:join(process.env.PHASE39_SCREENSHOTS,'phone-branch.png'),animations:'disabled'});
    }
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

test('phase35 portrait plays the Ottoman campaign, verifies a division and reads its adopted minutes', async () => {
  const { page,errors }=await open({width:390,height:844},true);
  try {
    await page.goto(url+'?scenario=grand&nation=ot');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.locator('#politics-tab').tap();
    await page.locator('#realm-council-panel > summary').tap();
    const section=page.locator('#realm-councils');
    await section.getByRole('heading',{name:'御前会議と帝国の諸勢力'}).waitFor();
    await section.getByRole('button',{name:'新秩序軍に向けて御前会議を開く'}).tap();
    await page.waitForFunction(()=>document.querySelector('#realm-council-feedback').textContent.includes('1792年以降'));
    assert.equal(await page.locator('#realm-council-sign').isVisible(),false);
    await section.getByRole('button',{name:'エジプトの穀物・港湾行政を委嘱'}).tap();
    await page.locator('#realm-council-sign').waitFor();
    assert.match(await page.locator('#realm-council-conditions').textContent(),/賛成.*必要.*イェニチェリ/s);
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#realm-council-sign').tap();
    await section.getByText('成立した議決 1件',{ exact:true }).tap();
    await section.getByText(/エジプトの穀物・港湾行政を委嘱.*票/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

test('phase35 portrait links the Polish Sejm to the constitution focus and displays the rival prerequisite', async () => {
  const { page,errors }=await open({width:390,height:844},true);
  try {
    await page.goto(url+'?scenario=grand&nation=pl');
    await page.locator('#campaign-start').tap();
    await page.locator('[data-module-group="country"]').tap();
    await page.getByRole('tab',{name:'国家方針',exact:true}).tap();
    await page.locator('#focus-campaign > summary').tap();
    await page.locator('#focus-graph').getByRole('button',{name:/五月憲法への投票/}).waitFor();
    await page.locator('#focus-search').fill('五月憲法への投票');
    await page.locator('#focus-graph').getByRole('button',{name:/五月憲法への投票/}).tap();
    const detail=page.locator('#focus-description');
    await detail.getByRole('button',{name:/前提.*四年議会の連盟手続を確認/}).tap();
    await detail.getByRole('heading',{name:'四年議会の連盟手続を確認'}).waitFor();
    assert.equal(await page.locator('#focus-begin').isEnabled(),true);
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

test('phase35 portrait opens foreign council proceedings after switching from direct play to observation', async () => {
  const { page,errors }=await open({width:390,height:844},true);
  try {
    await page.goto(url+'?scenario=grand&nation=fr');
    await page.locator('#campaign-start').tap();
    await page.locator('#open-world').tap();
    await page.locator('#world-mode').selectOption('spectator');
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#world-save-config').tap();
    await page.waitForFunction(()=>document.querySelector('#world-status').textContent.includes('反映'));
    await page.locator('#world-country').selectOption('nl');
    await page.waitForFunction(()=>/オランダ|ネーデルラント/.test(document.querySelector('#world-country-heading').textContent));
    await page.locator('#world-nation-panel #realm-council-panel > summary').tap();
    const section=page.locator('#world-nation-panel #realm-councils');
    await section.getByRole('heading',{name:'連邦議会と州の代表'}).waitFor();
    await section.getByRole('button',{name:'商人金融と連邦債務を承認'}).tap();
    await page.waitForFunction(()=>document.querySelector('#realm-council-conditions').textContent.includes('全代表の賛成'));
    assert.equal(await page.locator('#realm-council-sign').isVisible(),false);
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
});

for (const [name, width, height, touch] of [
  ['desktop', 1440, 900, false], ['phone', 390, 844, true],
  ['android-size', 412, 915, true], ['tablet', 820, 1180, true],
]) {
  test('phase40 ' + name + ' opens the official calendar through social reform and uses the same bill', async () => {
    const { page, errors } = await open({ width, height }, touch);
    try {
      await page.goto(url + '?scenario=grand&nation=gb');
      await page.locator('#campaign-start').click();
      if (await page.locator('#portrait-dock').isVisible()) await page.locator('[data-module-group="country"]').click();
      await page.locator('#society-tab').click();
      await page.locator('#social-reform').click();
      const laws = page.locator('#pol-statute-laws');
      await laws.getByRole('button', { name:'提出 · 身分別の免税特権を縮小' }).waitFor();
      assert.ok(await page.locator('#politics-panel').isVisible());
      assert.ok(await page.locator('#pol-laws-panel').isVisible());
      assert.equal(await page.locator('#pol-enact').isVisible(), false);
      assert.match(await laws.textContent(), /徴税 \+8%.*庶民院.*定足数.*貴族院.*定足数.*裁可/s);
      await laws.getByRole('button', { name:'提出 · 身分別の免税特権を縮小' }).click();
      const agenda = page.locator('#pol-statute-agenda');
      await agenda.getByText(/審議中/).waitFor();
      assert.match(await agenda.textContent(), /提出時の見込み · 庶民院.*貴族院/s);
      assert.ok(await agenda.getByRole('button', { name:'法案を取り下げる' }).isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.PHASE40_SCREENSHOTS) {
        await mkdir(process.env.PHASE40_SCREENSHOTS, { recursive:true });
        await agenda.scrollIntoViewIfNeeded();
        await page.screenshot({ path:join(process.env.PHASE40_SCREENSHOTS, name + '.png'), animations:'disabled' });
      }
      await agenda.getByRole('button', { name:'法案を取り下げる' }).click();
      const archive = page.locator('#pol-statute-ledger');
      await archive.locator('summary').click();
      await archive.getByText(/撤回/, { exact:false }).first().waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}
