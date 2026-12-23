// Runs the real alert scripts against a fake site and a fake ntfy on this machine, so
// nothing reaches the public channels:  node --test scripts/ntfy.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { RESORTS } = require('../resorts.js');

const today = new Date().toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(today + 'T12:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const [A, B, C] = RESORTS.map((r) => r.id);
const topic = (id) => `snowfc-c3b361-${id}-4in`;
const limited = (code) => [429, { code, http: 429, error: 'limit reached' }];

// Snow by days from today, e.g. { 1: 5 } = 5" tomorrow.
const forecast = (snow) => ({
  todayStr: today,
  days: Array.from({ length: 9 }, (_, i) => ({ date: day(i), snow: snow[i] || 0 })),
});

// answer(topic, nth try for that topic) -> [status, body, headers], or nothing to accept it.
async function run(script, resorts, answer, { state, env = {} } = {}) {
  const got = [];
  const tries = {};
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') return res.end(JSON.stringify({ generated: new Date().toISOString(), resorts }));
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const t = JSON.parse(body).topic;
      tries[t] = (tries[t] || 0) + 1;
      const [status, json, headers] = answer(t, tries[t]) || [200, {}];
      if (status === 200) got.push(t);
      res.writeHead(status, headers).end(JSON.stringify(json));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-'));
  const file = path.join(dir, 'state.json');
  if (state) fs.writeFileSync(file, JSON.stringify(state));
  const child = spawn(process.execPath, [path.join(__dirname, script)], {
    env: { PATH: process.env.PATH, SEND: '1', SITE_URL: url, NTFY_URL: url, ALERT_STATE: file, ...env },
  });
  let log = '';
  child.stdout.on('data', (c) => { log += c; });
  child.stderr.on('data', (c) => { log += c; });
  const code = await new Promise((ok) => child.on('close', ok));
  server.close();
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.rmSync(dir, { recursive: true });
  return { got, tries, code, log, saved };
}

const three = { [A]: forecast({ 1: 5 }), [B]: forecast({ 1: 5 }), [C]: forecast({ 1: 5 }) };

test('a refused alert does not stop the others, is not recorded, and fails the run', async () => {
  const r = await run('channel-alerts.cjs', three, (t) => t === topic(B) && [500, { error: 'no' }]);
  assert.deepStrictEqual(r.got, [topic(A), topic(C)]);
  assert.deepStrictEqual(Object.keys(r.saved), [topic(A), topic(C)]);
  assert.strictEqual(r.code, 1);
  assert.match(r.log, new RegExp(`::error::1 of 3 alerts not sent: ${topic(B)}`));
});

test('an unsent alert goes out on the next run, and sent ones do not repeat', async () => {
  const first = await run('channel-alerts.cjs', three, (t) => t === topic(B) && [500, {}]);
  const next = await run('channel-alerts.cjs', three, () => null, { state: first.saved });
  assert.deepStrictEqual(next.got, [topic(B)]);
  assert.strictEqual(next.code, 0);
});

test('waits as long as Retry-After says, then sends', async () => {
  const at = [];
  const r = await run('channel-alerts.cjs', three, (t, n) => {
    if (t !== topic(B)) return null;
    at.push(Date.now());
    return n === 1 && [...limited(42911), { 'Retry-After': '2' }];
  });
  assert.deepStrictEqual(r.got, [topic(A), topic(B), topic(C)]);
  assert.ok(at[1] - at[0] >= 2000);
  assert.strictEqual(r.code, 0);
});

test('a topic that stays rate limited is given up on after 5 tries, and the rest go out', async () => {
  const r = await run('channel-alerts.cjs', three, (t) => t === topic(A) && [...limited(42911), { 'Retry-After': '1' }]);
  assert.strictEqual(r.tries[topic(A)], 5);
  assert.deepStrictEqual(r.got, [topic(B), topic(C)]);
  assert.strictEqual(r.code, 1);
});

test('stops at the daily limit, with final calls sent before heads-ups', async () => {
  const mixed = { [A]: forecast({ 3: 5 }), [B]: forecast({ 1: 5 }), [C]: forecast({ 1: 5 }) };
  // B already had its heads-up, so tonight is its final call; C is new but also for tomorrow.
  const r = await run('channel-alerts.cjs', mixed, (t) => t === topic(C) && limited(42908), { state: { [topic(B)]: { [day(1)]: 'first' } } });
  assert.deepStrictEqual(r.got, [topic(B)]);
  assert.strictEqual(r.tries[topic(A)], undefined);
  assert.strictEqual(r.saved[topic(B)][day(1)], 'eve');
  assert.match(r.log, /::error::2 of 3 alerts not sent/);
  assert.strictEqual(r.code, 1);
});

test('gives up instead of waiting past the time limit', async () => {
  const r = await run('channel-alerts.cjs', three, (t) => t === topic(B) && [...limited(42911), { 'Retry-After': '60' }], { env: { NTFY_WAIT_MIN: '0.1' } });
  assert.deepStrictEqual(r.got, [topic(A)]);
  assert.match(r.log, /::error::2 of 3 alerts not sent/);
  assert.strictEqual(r.code, 1);
});

test('weekend alerts: a refused region does not stop the rest, and the private topic stays out of the log', async () => {
  const all = Object.fromEntries(RESORTS.map((r) => [r.id, forecast({ 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3, 7: 3 })]));
  const r = await run('weekend-alert.cjs', all, (t) => (t.endsWith('-ut') || t === 'secret-topic') && [500, { error: 'no' }], { env: { NTFY_TOPIC: 'secret-topic' } });
  assert.strictEqual(r.got.length, 9);
  assert.ok(r.got.includes('snowfc-c3b361-weekend-all'));
  assert.strictEqual(r.code, 1);
  assert.match(r.log, /::error::2 of 11 alerts not sent/);
  assert.ok(!r.log.includes('secret-topic'));
});
