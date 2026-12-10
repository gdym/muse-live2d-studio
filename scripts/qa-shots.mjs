// QA screenshot driver for the Muse Live2D fix-round-2 verification.
// Drives the built site (local dist via a static server, or a live URL) in
// headless Chromium (pipe transport + SwiftShader WebGL) and shoots the
// diagnostic set: neutral / yaw / pitch / roll / blink / mouth / starry /
// close-ups / mobile.
//
// Usage: node scripts/qa-shots.mjs <baseUrl> <outDir> [shot,shot,...]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2];
const outDir = process.argv[3];
const only = process.argv[4] ? new Set(process.argv[4].split(',')) : null;
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/opt/hatch/bin/hatch-chromium-sandbox',
  pipe: true,
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1440,900',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

// The sandboxed Chromium cannot reach the host network, so when the base URL
// is the fake origin http://qa.local we serve dist/ files via request
// interception instead of a real HTTP server.
if (baseUrl.startsWith('http://qa.local')) {
  const distDir = path.resolve('dist');
  const MIME = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
    '.task': 'application/octet-stream', '.ico': 'image/x-icon',
  };
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.origin !== 'http://qa.local') {
      req.abort().catch(() => {});
      return;
    }
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.join(distDir, rel);
    if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      req.respond({ status: 404, body: 'not found' }).catch(() => {});
      return;
    }
    req
      .respond({
        status: 200,
        contentType: MIME[path.extname(file)] || 'application/octet-stream',
        body: fs.readFileSync(file),
      })
      .catch(() => {});
  });
}
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300));
});

const url = `${baseUrl}/?mode=manual&char=muse`;
console.log('opening', url);
await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
await sleep(5000);

// Set a React-controlled range input by its row label text.
async function setSlider(labelSubstr, value) {
  const ok = await page.evaluate(
    (labelSubstr, value) => {
      const inputs = [...document.querySelectorAll('input[type="range"]')];
      for (const input of inputs) {
        let el = input;
        for (let depth = 0; depth < 6 && el; depth++) {
          el = el.parentElement;
          if (!el) break;
          const text = el.textContent || '';
          // The matching row must contain exactly this one slider, otherwise
          // a group container (e.g. all three Head sliders) matches first.
          if (
            text.includes(labelSubstr) &&
            text.length < 80 &&
            el.querySelectorAll('input[type="range"]').length === 1
          ) {
            const setter = Object.getOwnPropertyDescriptor(
              window.HTMLInputElement.prototype,
              'value'
            ).set;
            setter.call(input, String(value));
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            return text.trim().slice(0, 60);
          }
        }
      }
      return null;
    },
    labelSubstr,
    value
  );
  console.log(`slider "${labelSubstr}" -> ${value}:`, ok ?? 'NOT FOUND');
  return ok;
}

async function readSliderLabels() {
  return page.evaluate(() => {
    const out = [];
    for (const input of document.querySelectorAll('input[type="range"]')) {
      let el = input;
      for (let depth = 0; depth < 6 && el; depth++) {
        el = el.parentElement;
        if (!el) break;
        const text = (el.textContent || '').trim();
        if (text.length > 0 && text.length < 80) {
          out.push(`${text} = ${input.value}`);
          break;
        }
      }
    }
    return out;
  });
}

async function shot(name) {
  if (only && !only.has(name)) return;
  await sleep(1200);
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file });
  console.log('shot', file);
}

async function resetPose() {
  await setSlider('Head Yaw (X)', 0);
  await setSlider('Head Pitch (Y)', 0);
  await setSlider('Head Roll (Z)', 0);
  await setSlider('Left Eye Open', 1); await setSlider('Right Eye Open', 1);
  await setSlider('Mouth Open', 0);
  await setSlider('Starry Eyes', 0);
  await sleep(600);
}

console.log('sliders:', await readSliderLabels());

await resetPose();
await shot('neutral');

await setSlider('Head Yaw (X)', -30);
await shot('head-left');
await setSlider('Head Yaw (X)', 30);
await shot('head-right');
await setSlider('Head Yaw (X)', 0);

await setSlider('Head Pitch (Y)', 30);
await shot('head-down');
await setSlider('Head Pitch (Y)', -30);
await shot('pitch-minus');
await setSlider('Head Pitch (Y)', 0);

await setSlider('Head Roll (Z)', 30);
await shot('head-tilt');
await setSlider('Head Roll (Z)', 0);

await setSlider('Left Eye Open', 0); await setSlider('Right Eye Open', 0);
await shot('blink');
await setSlider('Left Eye Open', 1); await setSlider('Right Eye Open', 1);

await setSlider('Mouth Open', 1);
await shot('mouth-open');
await setSlider('Mouth Open', 0);

await setSlider('Starry Eyes', 1);
await setSlider('Left Eye Open', 1.08); await setSlider('Right Eye Open', 1.08);
await setSlider('Mouth Open', 0.82);
await shot('starry');
await resetPose();

// Face close-up via URL zoom/pan (reload keeps manual mode)
const closeUrl = `${baseUrl}/?mode=manual&char=muse&zoom=2.4&panY=-0.32`;
await page.goto(closeUrl, { waitUntil: 'networkidle2', timeout: 60000 });
await sleep(4500);
await shot('face-closeup');
await setSlider('Head Yaw (X)', -18);
await shot('face-closeup-turn');
await setSlider('Head Yaw (X)', 0);

// Mobile viewport
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
await sleep(4500);
await shot('mobile');

await browser.close();
console.log('done');
