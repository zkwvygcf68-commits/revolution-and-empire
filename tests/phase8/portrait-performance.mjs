import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const output = process.argv[2];
if (!output) throw Error('Pass a JSON output path.');
const html = await readFile(new URL('../../index.html', import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const results = [];
try {
  for (const [width, height] of [[320, 568], [390, 844], [430, 932]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
    await page.route('http://127.0.0.1:3000/**', route => route.fulfill({ body: html, contentType: 'text/html; charset=UTF-8' }));
    await page.goto('http://127.0.0.1:3000/?scenario=grand&nation=fr');
    await page.getByRole('button', { name: '作戦を立てる' }).tap();
    const details = await page.evaluate(async () => {
      const canvas = document.querySelector('#map');
      const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
      await raf();
      const samples = [];
      for (let index = 0; index < 16; index++) {
        const start = performance.now();
        document.querySelector(index % 2 ? '#zoom-out' : '#zoom-in').click();
        await raf();
        await raf();
        samples.push(Math.round(performance.now() - start));
      }
      samples.sort((a, b) => a - b);
      const box = canvas.getBoundingClientRect();
      return { cssWidth: box.width, cssHeight: box.height, canvasWidth: canvas.width, canvasHeight: canvas.height,
        zoomPaintP95Ms: samples[Math.ceil(samples.length * .95) - 1], zoomSamples: samples };
    });
    const cdp = await page.context().newCDPSession(page);
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    assert.equal(details.cssWidth, width);
    assert.ok(details.cssHeight > height * .5);
    assert.ok(details.canvasWidth <= Math.ceil(width * 1.5));
    results.push({ width, height, ...details, mainThreadHeapBytes: Math.round(usedSize) });
    await page.close();
  }
  await writeFile(output, JSON.stringify({ chromium: browser.version(),
    method: 'Headless Chromium with touch emulation and DPR3. Zoom click through two animation frames; main CDP execution-context heap only.',
    results }, null, 2) + '\n');
} finally {
  await browser.close();
}
