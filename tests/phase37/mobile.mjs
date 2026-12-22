import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { loadArtifact } from '../support/worker-harness.mjs';

const [baseline, candidate, output] = process.argv.slice(2);
assert.ok(baseline && candidate && output, 'Pass baseline, candidate and result paths.');
const engine = process.env.TEST_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
});
const origin = 'http://127.0.0.1:3000';
const initialUrl = origin + '/?scenario=grand&nation=fr&seed=37037';

async function open(html, viewport) {
  const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ body: html, contentType: 'text/html; charset=UTF-8' });
    if (!/^\/assets\/(art\/|audio\/(music|effects|ambience)\/)[a-z0-9-]+\.(webp|mp3)$/.test(path)) {
      return route.fulfill({ status: 404 });
    }
    const contentType = path.endsWith('.mp3') ? 'audio/mpeg' : 'image/webp';
    return route.fulfill({ body: await readFile(new URL('../..' + path, import.meta.url)), contentType });
  });
  await page.addInitScript(() => {
    window.mapAudit = { pixels: 0, paints: 0 };
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
      if (this.canvas.id === 'map') window.mapAudit.pixels = Math.max(window.mapAudit.pixels, source.width * source.height);
      return draw.call(this, source, ...args);
    };
    const gradient = CanvasRenderingContext2D.prototype.createLinearGradient;
    CanvasRenderingContext2D.prototype.createLinearGradient = function (...args) {
      if (!this.canvas.id && this.canvas.width * this.canvas.height > 1_000_000) window.mapAudit.paints++;
      return gradient.call(this, ...args);
    };
    const GameWorker = window.Worker;
    window.Worker = class extends GameWorker {
      constructor(...args) {
        super(...args);
        window.gameWorker = this;
      }
      postMessage(command) {
        if (window.holdSave && command.type === 'save-campaign') {
          window.releaseSave = () => super.postMessage(command);
          window.holdSave = false;
        } else super.postMessage(command);
      }
    };
  });
  return { page, errors };
}

async function mapTrial(html) {
  const { page, errors } = await open(html, { width: 820, height: 1180 });
  try {
    await page.goto(initialUrl);
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    await page.waitForFunction(() => window.mapAudit.pixels > 0);
    const portrait = await page.evaluate(async () => {
      const wait = () => new Promise(resolve => requestAnimationFrame(resolve));
      const rebuildBefore = window.mapAudit.paints;
      const select = document.querySelector('#map-mode');
      for (const mode of ['terrain', 'political', 'terrain']) {
        select.value = mode;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await wait();
      await wait();
      const samples = [];
      for (let i = 0; i < 12; i++) {
        const start = performance.now();
        document.querySelector(i % 2 ? '#zoom-out' : '#zoom-in').click();
        await wait();
        await wait();
        samples.push(Math.round(performance.now() - start));
      }
      samples.sort((a, b) => a - b);
      const canvas = document.querySelector('#map');
      return { dock: !document.querySelector('#portrait-dock').hidden,
        landPixels: window.mapAudit.pixels, landRebuilds: window.mapAudit.paints - rebuildBefore,
        canvasPixels: canvas.width * canvas.height, zoomP95ms: samples[Math.ceil(samples.length * .95) - 1],
        width: canvas.clientWidth, height: canvas.clientHeight, zoomSamples: samples };
    });
    await page.locator('#open-map-search').tap();
    await page.locator('#map-search-query').fill('リール');
    await page.locator('#map-search-results button').filter({ hasText: 'リール' }).first().tap();
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.waitForFunction(() => document.querySelector('#map').clientWidth !== 820);
    assert.equal(await page.locator('#detail-title').textContent(), 'リール');
    assert.ok(await page.locator('#portrait-dock').isHidden());
    assert.equal(await page.locator('#map-mode').inputValue(), 'terrain');
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.waitForFunction(() => document.querySelector('#map').clientWidth === 820);
    assert.equal(await page.locator('#detail-title').textContent(), 'リール');
    assert.equal(await page.locator('#map-mode').inputValue(), 'terrain');
    assert.deepEqual(errors, []);
    return portrait;
  } finally {
    await page.close();
  }
}

async function checkpointTrial(html) {
  const { page, errors } = await open(html, { width: 390, height: 844 });
  try {
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(initialUrl);
    await button('作戦を立てる').tap();
    await page.locator('#portrait-speed').selectOption('24');
    await button('時間を進める').tap();
    await page.waitForFunction(() => document.querySelector('#hour').textContent !== '00:00');
    await button('一時停止').tap();
    await page.locator('[data-module-group="menu"]').tap();
    await page.locator('#portrait-campaign').tap();
    await page.evaluate(() => { window.holdSave = true; });
    await button('保存').tap();
    await page.waitForFunction(() => Boolean(window.releaseSave));
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      window.releaseSave();
    });
    await page.waitForFunction(() => document.querySelector('#campaign-message').textContent.includes('保存しました'));
    await page.waitForFunction(() => !document.querySelector('#save-slot').disabled);
    await page.locator('#save-slot').selectOption('auto');
    const checkpoint = (await page.locator('#campaign-saved').textContent()).includes('保存日時');
    const hour = await page.locator('#hour').textContent();
    const date = await page.locator('#date').getAttribute('datetime');
    if (checkpoint) {
      await page.goto(initialUrl + '&resume=1&slot=auto');
      await page.waitForFunction(hour => document.querySelector('#hour').textContent === hour, hour);
      assert.equal(await page.locator('#hour').textContent(), hour);
      assert.equal(await page.locator('#date').getAttribute('datetime'), date);
      assert.ok(await button('時間を進める').isEnabled());
    }
    assert.deepEqual(errors, []);
    return { checkpoint, hour, resumedPaused: checkpoint };
  } finally {
    await page.close();
  }
}

async function observeAtHighSpeed(html) {
  const { page, errors } = await open(html, { width: 390, height: 844 });
  try {
    await page.addInitScript(() => localStorage.setItem('revolution-and-empire:autosave', 'off'));
    await page.goto(initialUrl + '&control=spectator');
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    const result = await page.evaluate(async () => {
      const worker = window.gameWorker;
      function receive(type, predicate = () => true) {
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            worker.removeEventListener('message', listener);
            reject(Error('Timed out waiting for ' + type));
          }, 15000);
          function listener({ data }) {
            if (data.type !== type || !predicate(data)) return;
            clearTimeout(timeout);
            worker.removeEventListener('message', listener);
            resolve(data);
          }
          worker.addEventListener('message', listener);
        });
      }
      worker.postMessage({ type: 'set-speed', speed: 2400 });
      const started = receive('time', data => !data.time.paused);
      worker.postMessage({ type: 'toggle-pause' });
      const { time: { timestamp: start } } = await started;
      const firstBatch = await receive('tick');
      const secondBatch = await receive('tick');
      const partialStart = performance.now();
      await new Promise(resolve => setTimeout(resolve, 140));
      const sent = performance.now();
      const paused = receive('time', data => data.time.paused);
      worker.postMessage({ type: 'pause', checkpoint: true });
      const { time, checkpoint } = await paused;
      return { fullHours: (secondBatch.time.timestamp - start) / 3600000,
        firstBatchHours: (firstBatch.time.timestamp - start) / 3600000,
        lastHours: (time.timestamp - secondBatch.time.timestamp) / 3600000,
        pauseReplyMs: Math.round(performance.now() - sent), pauseDelayMs: Math.round(sent - partialStart),
        checkpoint: Boolean(checkpoint) };
    });
    assert.equal(result.fullHours, 480);
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await page.close();
  }
}

async function soak(html, batches) {
  const { page, errors } = await open(html, { width: 390, height: 844 });
  try {
    const start = performance.now();
    const url = initialUrl + '&control=spectator';
    await page.goto(url);
    await page.getByRole('button', { name: '作戦を立てる', exact: true }).tap();
    const cdp = engine === 'chromium' ? await page.context().newCDPSession(page) : null;
    await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const heap = async () => (await cdp?.send('Runtime.getHeapUsage'))?.usedSize;
    const openingHeap = await heap();
    await page.evaluate(() => {
      const worker = window.gameWorker;
      window.soakTicks = [];
      worker.addEventListener('message', ({ data }) => {
        if (data.type === 'tick') window.soakTicks.push(data.time.timestamp);
      });
      worker.postMessage({ type: 'set-speed', speed: 2400 });
      worker.postMessage({ type: 'toggle-pause' });
    });
    const awaitTicks = count => page.waitForFunction(count => window.soakTicks?.length >= count, count, { timeout: 180000 });
    await awaitTicks(2);
    await page.context().setOffline(true);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => document.querySelector('#portrait-dock').hidden);
    await awaitTicks(Math.ceil(batches / 2));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => !document.querySelector('#portrait-dock').hidden);
    await awaitTicks(batches);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await page.getByRole('button', { name: '時間を進める', exact: true }).waitFor();
    const end = await page.locator('#date').getAttribute('datetime');
    const endHour = await page.locator('#hour').textContent();
    const ticks = await page.evaluate(() => window.soakTicks);
    await page.context().setOffline(false);
    await page.locator('[data-module-group="menu"]').tap();
    await page.locator('#portrait-campaign').tap();
    await page.waitForFunction(() => !document.querySelector('#save-slot').disabled);
    await page.locator('#save-slot').selectOption('auto');
    assert.match(await page.locator('#campaign-saved').textContent(), /保存日時/);
    const finalHeap = await heap();
    await page.goto(url + '&resume=1&slot=auto');
    await page.waitForFunction(({ end, endHour }) => document.querySelector('#date').dateTime === end &&
      document.querySelector('#hour').textContent === endHour, { end, endHour });
    assert.ok(await page.getByRole('button', { name: '時間を進める', exact: true }).isEnabled());
    assert.ok(ticks.every((time, index) => index === 0 || time > ticks[index - 1]));
    assert.deepEqual(errors, []);
    return { elapsedMs: Math.round(performance.now() - start), ticks: ticks.length, end, endHour,
      observedHours: (ticks.at(-1) - Date.UTC(1789, 0, 1)) / 3600000, openingHeap, finalHeap,
      mainThreadThrottle: cdp ? 4 : null, rotated: true, offlineDuringProgress: true, resumedPaused: true };
  } finally {
    await page.close();
  }
}

try {
  const batches = Number(process.env.PHASE37_SOAK_BATCHES ?? 0);
  if (batches) {
    assert.ok(Number.isSafeInteger(batches) && batches >= 8);
    const html = await readFile(candidate);
    const result = { browser: engine, version: browser.version(), ...(await soak(html, batches)) };
    await writeFile(output, JSON.stringify(result, null, 2) + '\n');
    console.log(result);
  } else {
    const results = {};
    for (const [key, path] of [['baseline', baseline], ['candidate', candidate]]) {
      const html = await readFile(path);
      const artifact = await loadArtifact(path);
      results[key] = { worker: artifact.workerSha256, map: await mapTrial(html),
        save: await checkpointTrial(html), clock: await observeAtHighSpeed(html) };
    }
    await writeFile(output, JSON.stringify({ browser: engine, version: browser.version(), results }, null, 2) + '\n');
    assert.equal(results.baseline.map.dock, false);
    assert.equal(results.candidate.map.dock, true);
    assert.equal(results.baseline.save.checkpoint, false);
    assert.equal(results.candidate.save.resumedPaused, true);
    assert.ok(results.candidate.map.landPixels < results.baseline.map.landPixels * .55);
    assert.equal(results.candidate.map.landRebuilds, 1);
    assert.ok(results.baseline.map.landRebuilds > results.candidate.map.landRebuilds);
    assert.equal(results.candidate.clock.checkpoint, true);
    console.log(engine, browser.version(), results);
  }
} finally {
  await browser.close();
}
