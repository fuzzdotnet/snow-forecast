// Sends alerts through ntfy, waiting when it says to slow down. Shared by alerts.cjs,
// channel-alerts.cjs and weekend-alert.cjs.
//
// ntfy limits each sender in three ways that matter here:
//   - requests: 60 at once, then one more every 5 s (error 42901)
//   - new topics: 100 at once, then one more a minute (42911). A topic nobody has used
//     lately counts as new again, so on a big storm night most channels do.
//   - messages: 250 a day (42908), so waiting doesn't help
// Each 429 says how long to wait in its Retry-After header.
//
// NTFY_URL points it at a test server; NTFY_WAIT_MIN is the longest a run may go on for.

const URL = process.env.NTFY_URL || 'https://ntfy.sh/';
const DEADLINE = Date.now() + (process.env.NTFY_WAIT_MIN ? +process.env.NTFY_WAIT_MIN : 60) * 60e3;
const MAX_TRIES = 5; // per message
const DAILY_LIMIT = 42908;
const NEW_TOPICS = 42911;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Sends one message, or throws. An error with `stop` set means no later message would get
// through on this run either.
async function publish(msg) {
  for (let i = 1; ; i++) {
    const res = await fetch(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(30e3),
    });
    if (res.ok) return;
    const text = await res.text();
    const err = new Error(`ntfy ${res.status}: ${text.trim()}`);
    if (res.status !== 429) throw err;
    let code;
    try { code = JSON.parse(text).code; } catch {}
    if (code === DAILY_LIMIT) { err.stop = true; throw err; }
    if (i >= MAX_TRIES) throw err;
    const secs = +res.headers.get('retry-after') || (code === NEW_TOPICS ? 60 : 6 * i);
    if (Date.now() + secs * 1000 > DEADLINE) { err.stop = true; throw err; }
    console.log(`ntfy asked to slow down (${code || 429}); waiting ${secs} s`);
    await sleep(secs * 1000 + 250);
  }
}

// Sends every message in turn; one that is refused doesn't hold back the rest. Calls
// onSent(item) after each success. Items are { name, msg }; name is what the log shows.
// Returns how many were sent, and fails the run (exit code 1) if any were not.
async function publishAll(items, onSent = () => {}) {
  let sent = 0;
  const unsent = [];
  for (let i = 0; i < items.length; i++) {
    try {
      await publish(items[i].msg);
    } catch (e) {
      console.error(`${items[i].name}: not sent, ${e.message}`);
      unsent.push(items[i].name);
      if (!e.stop) continue;
      unsent.push(...items.slice(i + 1).map((x) => x.name));
      break;
    }
    sent++;
    onSent(items[i]);
  }
  if (unsent.length) {
    console.log(`::error::${unsent.length} of ${items.length} alerts not sent: ${unsent.join(', ')}`);
    process.exitCode = 1;
  }
  return sent;
}

module.exports = { publish, publishAll };
