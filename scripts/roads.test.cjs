// Runs scripts/roads.cjs against made-up road feeds:  node --test scripts/roads.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// Loaded into roads.cjs: answers its requests, and keeps its output out of data/.
const STUB = `
const fs = require('fs');
const { down, last } = JSON.parse(process.env.STUB);
const write = fs.writeFileSync;
fs.writeFileSync = (f, s) => write(process.env.OUT_FILE, s);
const sign = (route, lat, lon, status) => ({ cc: { recordTimestamp: { recordDate: '2026-12-23', recordTime: '11:00:00' }, inService: 'true',
  location: { route, latitude: lat, longitude: lon, locationName: 'Test sign' }, statusData: { status, statusTimestamp: {} } } });
globalThis.fetch = async (url) => {
  const json = (x) => new Response(JSON.stringify(x));
  if (String(url).includes('/data/roads.json')) return json(last);
  const d = String(url).match(/cwwp2.*\\/data\\/d(\\d+)\\//)?.[1];
  if (!d || down.includes(+d)) return new Response('', { status: 503 });
  // Heavenly's US-50 is in district 3, Mammoth's SR-203 in district 9.
  return json({ data: d === '3' ? [sign('US-50', 38.85, -119.98, 'R-0')] : d === '9' ? [sign('SR-203', 37.65, -119.03, 'R-1')] : [] });
};`;

function roads(down, last = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roads-'));
  const stub = path.join(dir, 'stub.cjs'), out = path.join(dir, 'roads.json');
  fs.writeFileSync(stub, STUB);
  spawnSync(process.execPath, ['--require', stub, path.join(__dirname, 'roads.cjs')], {
    env: { PATH: process.env.PATH, SITE_URL: 'http://site.test/', OUT_FILE: out, STUB: JSON.stringify({ down, last }) },
  });
  const r = JSON.parse(fs.readFileSync(out, 'utf8'));
  fs.rmSync(dir, { recursive: true });
  return r;
}
const statusOf = (r, id, road) => r.mountains[id]?.find((x) => x.road.startsWith(road))?.status;

test('one Caltrans district down: other roads update, its own keep their last status', () => {
  const before = roads([]);
  assert.match(statusOf(before, 'heavenly', 'US-50'), /No chain controls/);
  assert.match(statusOf(before, 'mammoth-mountain', 'SR-203'), /R-1/);
  before.mountains.heavenly[0].status = 'last heavenly status';
  before.mountains['mammoth-mountain'][0].status = 'last mammoth status';
  const after = roads([3], before);
  assert.strictEqual(statusOf(after, 'heavenly', 'US-50'), 'last heavenly status');
  assert.match(statusOf(after, 'mammoth-mountain', 'SR-203'), /R-1/);
  assert.match(after.sources.caltrans, /district 3/);
});

test('a last status over 12 hours old is dropped, not shown as current', () => {
  const before = roads([]);
  for (const list of Object.values(before.mountains)) for (const e of list) e.checked = new Date(Date.now() - 13 * 3600e3).toISOString();
  const after = roads([3], before);
  assert.strictEqual(statusOf(after, 'heavenly', 'US-50'), undefined);
  assert.match(statusOf(after, 'mammoth-mountain', 'SR-203'), /R-1/);
});
