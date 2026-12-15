// Phone and desktop screenshots of the new features (run by features-preview.yml).
const { chromium } = require('playwright');
const fs = require('fs');
const [base, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const log = [];
const card = (p, title) => p.locator('section.card', { has: p.locator('h2', { hasText: title }) }).first();
async function shot(loc, file) {
  try { await loc.scrollIntoViewIfNeeded({ timeout: 5000 }); await loc.screenshot({ path: `${out}/${file}.png`, timeout: 15000 }); log.push(`ok ${file}`); }
  catch (e) { log.push(`FAIL ${file}: ${e.message.split('\n')[0]}`); }
}
async function run(name, viewport, resortId, dark) {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, colorScheme: dark ? 'dark' : 'light' });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') log.push(`[${name}] console: ${m.text()}`); });
  p.on('pageerror', (e) => log.push(`[${name}] pageerror: ${e.message}`));
  await p.goto(`${base}index.html#${resortId}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelector('#days .drow'), null, { timeout: 90000 }).catch(() => log.push(`[${name}] forecast did not load`));
  await p.waitForTimeout(8000);
  const tab = async (t) => { await p.click(`#tabs button[data-tab="${t}"]`); await p.waitForTimeout(2500); };
  await shot(card(p, 'Snow Summary'), `${name}-summary`);
  await tab('daily');
  await p.waitForTimeout(6000); // forecaster notes
  await shot(card(p, 'Daily forecast'), `${name}-daily`);
  await shot(card(p, 'Powder rating'), `${name}-powder-rating`);
  await shot(card(p, 'Snowmaking weather'), `${name}-snowmaking`);
  await shot(card(p, 'Forecaster notes'), `${name}-forecaster-notes`);
  await p.click('#days .drow .dmain').catch(() => {});
  await p.waitForTimeout(1500);
  await shot(p.locator('#days .drow.open').first(), `${name}-day-detail`);
  await tab('hourly');
  await shot(card(p, 'hour by hour'), `${name}-hourly`);
  await tab('models');
  await p.waitForTimeout(5000);
  for (const k of ['t', 'w', 'sl']) {
    await p.click(`#rangeSeg button[data-kind="${k}"]`).catch(() => {}); await p.waitForTimeout(800);
    await shot(card(p, 'Forecast range'), `${name}-models-${k}`);
  }
  await p.click('#rangeSeg button[data-kind="snow"]').catch(() => {});
  await shot(card(p, 'Last 3 runs'), `${name}-last-3-runs`);
  await b.close();
}
(async () => {
  await run('phone', { width: 390, height: 844 }, 'purgatory', false);
  await run('phone-dark', { width: 390, height: 844 }, 'purgatory', true);
  await run('desktop', { width: 1280, height: 900 }, 'purgatory', false);
  await run('phone-alta', { width: 390, height: 844 }, 'alta', false);
  fs.writeFileSync(`${out}/log.txt`, log.join('\n') + '\n');
  console.log(log.join('\n'));
})();
