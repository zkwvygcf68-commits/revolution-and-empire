import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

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
  await page.route('http://127.0.0.1:3000/**', route =>
    route.fulfill({ body: html, contentType: 'text/html; charset=UTF-8' }));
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
      await page.getByRole('tab', { name: '財政・徴兵', exact: true }).click();
      assert.match(await page.locator('#economy-heading').textContent(), /フランス/);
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
    const data = await page.evaluate(() => JSON.parse(localStorage.getItem('revolution-and-empire:save:grand-gb')));
    assert.equal(data.scenarioId, 'grand-gb');
    assert.equal(data.version, 12);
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

test('phone landscape can appoint a minister, arrange passage and preview a peace congress', async () => {
  const { page, errors } = await open({ width: 844, height: 390 }, true);
  try {
    await page.goto(url + '?scenario=grand&nation=gb');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).click();
    await page.getByRole('tab', { name: '政治', exact: true }).click();
    await page.locator('#pol-institutions summary').click();
    assert.match(await page.locator('#pol-head').textContent(), /ハノーヴァー家/);
    await page.locator('#pol-cabinet label').filter({ hasText: '財務大臣' }).locator('select').selectOption('aristocrats');
    await page.waitForFunction(() => document.querySelector('#pol-institution-feedback').textContent.includes('閣僚を任命'));
    assert.ok(await page.locator('#pol-laws').getByText('施行費', { exact: false }).count() > 0);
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
    assert.match(await page.locator('#sea-manifest').textContent(), /戦列艦.*船体/);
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
    assert.equal(await page.locator('#grand-nation option').count(), 9);
    await button('作戦を立てる').click();
    await page.getByRole('tab', { name: '国家方針', exact: true }).click();
    assert.ok(await page.locator('[data-focus="pl-sejm"]').isVisible());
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
