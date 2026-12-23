// Snow Forecast widget for Scriptable (https://scriptable.app).
//
// Setup: paste this into a Scriptable script, add a Scriptable widget to your
// Home Screen, long-press it → Edit Widget → choose this script.
// Parameter (optional): any mountain, e.g. purgatory or wolf creek. For a list,
// separate them with commas: purgatory, wolf creek, alta. "all" shows a starter list.
// Blank means Purgatory.

const SITE = 'https://kmaassrock.github.io/snow-forecast/';
const STARTER_LIST = ['purgatory', 'wolf-creek', 'vail', 'park-city', 'whistler'];
const POWDER_DAY_IN = 6; // like the site: a day with at least this much gets an orange top
const LIFTS_OPEN = 9, LIFTS_CLOSE = 16;

const C = {
  top: new Color('#123072'),
  bottom: new Color('#0a1228'),
  text: Color.white(),
  muted: new Color('#a9b8d6'),
  line: new Color('#ffffff', 0.18),
  tile: new Color('#ffffff', 0.09),
  next: new Color('#2f72ee'), // the "Next 5 days" tile
  big: new Color('#ffa64d'),
};
// Snow type colors, as on the site (dark theme).
const QUALITY = { 't-wet': '#909bb0', 't-med': '#4f8bff', 't-light': '#56ccf7', 't-dry': '#b98cfb' };
const TYPE = { 't-wet': 'Heavy, wet', 't-med': 'Medium', 't-light': 'Light', 't-dry': 'Dry powder' };
const BIG_HEX = '#f59331';

const fmt = (x) => (x == null ? '–' : x < 0.05 ? '0"' : x < 1 ? `${x.toFixed(1)}"` : `${Math.round(x)}"`);
const weekday = (date) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${date}T12:00:00Z`).getUTCDay()];
const total = (list) => list.reduce((a, b) => a + b, 0);

// ---------- data ----------

// A data file from the site, falling back to the last good copy when offline.
async function loadFile(name, ok) {
  const fm = FileManager.local();
  const file = fm.joinPath(fm.cacheDirectory(), `snow-${name}`);
  try {
    const req = new Request(`${SITE}data/${name}`);
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    if (!ok(data)) throw new Error(`bad ${name}`);
    fm.writeString(file, JSON.stringify(data));
    return data;
  } catch (e) {
    if (fm.fileExists(file)) return JSON.parse(fm.readString(file));
    throw e;
  }
}

const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// A mountain by id or name; the start of a name is enough ("wolf" finds Wolf Creek).
function findResort(resorts, text) {
  const q = plain(text);
  if (!q) return null;
  return resorts.find((r) => plain(r.id) === q || plain(r.name) === q)
    || resorts.find((r) => plain(r.name).startsWith(q)) || resorts.find((r) => plain(r.name).includes(q)) || null;
}

// The mountain's current hour, "2026-12-24T08:00".
function localHour(tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:00`;
}
const addHours = (time, n) => new Date(Date.parse(`${time}:00Z`) + n * 3600e3).toISOString().slice(0, 16);

// One mountain as the widget shows it, brought up to this hour. A ski day runs 4 pm the day
// before to 4 pm. The file is rebuilt every few hours; hours that passed since then move from
// "coming" to "fell" here, and yesterday drops off after midnight.
function mountain(r, e) {
  const now = localHour(r.tz), today = now.slice(0, 10), hour = +now.slice(11, 13);
  const days = (e?.days || []).map((d) => ({ ...d, fell: d.fell || 0 }));
  (e?.hrs?.snow || []).forEach((inches, i) => {
    const t = addHours(e.hrs.from, i + 1); // the hour that ends at t
    if (t > now) return;
    const date = +t.slice(11, 13) >= LIFTS_CLOSE ? addHours(t, 24).slice(0, 10) : t.slice(0, 10);
    const d = days.find((x) => x.date === date);
    if (!d) return;
    const moved = Math.min(d.snow, inches);
    d.snow -= moved; d.fell += moved;
  });
  for (const d of days) if (d.date === today && hour >= LIFTS_CLOSE) { d.fell += d.snow; d.snow = 0; }
  const left = days.filter((d) => d.date >= today).map((d) => ({
    ...d, today: d.date === today, label: d.date === today ? 'Today' : weekday(d.date),
    fell: d.fell >= 0.5 ? d.fell : 0, // under half an inch isn't worth splitting the day for
  }));
  // Before 9 am the next first chair is today's; after, it's tomorrow's.
  const morning = left.find((d) => (hour < LIFTS_OPEN ? d.today : d.date > today));
  return {
    id: r.id, name: r.name, days: left, morning,
    next5: left.length ? total(left.slice(0, 5).map((d) => d.snow)) : null,
    last24: e?.recent24 || null,
    powder: left.slice(0, 5).some((d) => d.snow >= POWDER_DAY_IN),
  };
}

// ---------- drawing ----------

const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');

// Diagonal stripes inside a box (Scriptable can't clip, so each line is cut to fit).
function stripes(ctx, x, y, w, h, hex) {
  ctx.setFillColor(new Color(hex, 0.28));
  ctx.fillRect(new Rect(x, y, w, h));
  ctx.setStrokeColor(new Color(hex, 0.75));
  ctx.setLineWidth(1.5);
  for (let c = 4; c < w + h; c += 5) {
    const path = new Path();
    path.move(new Point(x + Math.max(0, c - h), y + Math.min(h, c)));
    path.addLine(new Point(x + Math.min(w, c), y + Math.max(0, c - w)));
    ctx.addPath(path);
    ctx.strokePath();
  }
}

// One bar per day, colored by snow type with an orange top on powder days. Today: the striped
// bottom already fell, the solid part is still to come.
function barsImage(days, w, h, { labels = true } = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const below = labels ? 15 : 0, above = labels ? (days.some((d) => d.fell) ? 25 : 14) : 0;
  const slot = w / days.length, bw = Math.min(26, slot * 0.66);
  const base = h - below, plot = base - above;
  const max = Math.max(3, ...days.map((d) => d.snow + d.fell));
  const write = (text, x, y, font, color) => {
    ctx.setFont(font);
    ctx.setTextColor(color);
    ctx.drawTextInRect(text, new Rect(x - 6, y, slot + 12, 14));
  };
  ctx.setTextAlignedCenter();
  days.forEach((d, i) => {
    const left = i * slot, x = left + (slot - bw) / 2;
    const hex = QUALITY[d.q] || QUALITY['t-med'];
    const hFell = (plot * d.fell) / max, hSnow = d.snow < 0.05 ? 0 : Math.max(2, (plot * d.snow) / max);
    ctx.setFillColor(C.line);
    ctx.fillRect(new Rect(x, base - 1, bw, 1));
    if (hFell) stripes(ctx, x, base - hFell, bw, hFell, hex);
    const top = base - hFell - hSnow;
    if (hSnow && d.snow >= POWDER_DAY_IN) {
      const n = 16; // no gradients here either: blend it in thin slices
      for (let k = 0; k < n; k++) {
        ctx.setFillColor(new Color(mix(BIG_HEX, hex, Math.min(1, (k / n) * 2))));
        ctx.fillRect(new Rect(x, top + (hSnow * k) / n, bw, hSnow / n + 0.3));
      }
    } else if (hSnow) {
      ctx.setFillColor(new Color(hex));
      ctx.fillRect(new Rect(x, top, bw, hSnow));
    }
    if (!labels) return;
    write(d.today && slot < 28 ? 'Tdy' : d.label, left, base + 2, d.today ? Font.boldSystemFont(10) : Font.mediumSystemFont(10), d.today ? C.text : C.muted);
    let y = top - 13;
    if (d.fell) { write(`${fmt(d.fell)} fell`, left, y, Font.mediumSystemFont(8), C.muted); y -= 11; }
    if (d.snow >= 0.5) write(`${d.fell ? '+' : ''}${fmt(d.snow)}`, left, y, Font.boldSystemFont(11), d.snow >= POWDER_DAY_IN ? C.big : C.text);
  });
  return ctx.getImage();
}

function addText(stack, text, font, color) {
  const t = stack.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

function addBars(stack, days, w, h, opts) {
  const img = stack.addImage(barsImage(days, w, h, opts));
  img.imageSize = new Size(w, h);
}

// Fixed-width column inside a row, so rows line up.
function cell(row, width, text, font, color, right) {
  const c = row.addStack();
  c.size = new Size(width, 0);
  if (right) c.addSpacer();
  const t = addText(c, text, font, color);
  if (!right) c.addSpacer();
  return t;
}

// A tile like the ones at the top of a mountain's page.
function tile(row, width, height, label, value, sub, { fill = C.tile, color = C.text } = {}) {
  const t = row.addStack();
  t.layoutVertically();
  t.size = new Size(width, height);
  t.backgroundColor = fill;
  t.cornerRadius = 10;
  t.setPadding(6, 9, 6, 6);
  addText(t, label.toUpperCase(), Font.boldSystemFont(8), fill === C.next ? C.text : C.muted);
  addText(t, value, Font.heavySystemFont(height > 55 ? 24 : 20), color);
  if (sub) addText(t, sub, Font.systemFont(9), fill === C.next ? C.text : C.muted);
  return t;
}
const tiles = {
  next5: (row, m, w, h, sub) => tile(row, w, h, 'Next 5 days', fmt(m.next5), sub && m.days.length ? `thru ${m.days[Math.min(4, m.days.length - 1)].label}` : '', { fill: C.next }),
  last24: (row, m, w, h, sub) => tile(row, w, h, 'Last 24 hrs', m.last24 ? `${m.last24.est ? '~' : ''}${fmt(m.last24.inches)}` : '–', sub ? (m.last24?.est ? 'estimate' : m.last24 ? 'measured' : 'no reading') : '',
    { color: m.last24?.inches >= POWDER_DAY_IN ? C.big : C.text }),
  morning: (row, m, w, h, sub) => tile(row, w, h, 'By 9 am', fmt(m.morning?.n), sub && m.morning ? (m.morning.today ? 'today' : m.morning.label) : '', { color: m.morning?.n >= 4 ? C.big : C.text }),
};

// Today in a few words: what fell and what's left, or what's due by first chair.
function todayLine(m) {
  const d = m.days.find((x) => x.today);
  if (d?.fell) return d.snow >= 0.5 ? `Today +${fmt(d.snow)} · ${fmt(d.fell)} fell` : `Today ${fmt(d.fell)} already fell`;
  return m.morning ? `${fmt(m.morning.n)} by 9 am ${m.morning.today ? 'today' : m.morning.label}` : '';
}

// ---------- layouts ----------

function small(w, m) {
  addText(w, m.name, Font.boldSystemFont(13), C.text);
  const row = w.addStack();
  row.bottomAlignContent();
  addText(row, fmt(m.next5), Font.heavySystemFont(32), m.powder ? C.big : C.text);
  row.addSpacer(5);
  addText(row, 'next 5 days', Font.mediumSystemFont(10), C.muted);
  addText(w, todayLine(m), Font.semiboldSystemFont(11), C.text);
  w.addSpacer();
  addBars(w, m.days.slice(0, 7), 130, 40, { labels: false });
}

function medium(w, m, when) {
  const row = w.addStack();
  const left = row.addStack();
  left.layoutVertically();
  left.size = new Size(96, 0);
  addText(left, m.name, Font.boldSystemFont(14), C.text);
  left.addSpacer(5);
  tiles.next5(left, m, 92, 46);
  left.addSpacer(5);
  tiles.last24(left, m, 92, 46);
  row.addSpacer(10);
  const right = row.addStack();
  right.layoutVertically();
  addBars(right, m.days.slice(0, 6), 192, 112);
  const foot = right.addStack();
  foot.addSpacer();
  addText(foot, when, Font.systemFont(8), C.muted);
}

function large(w, m, when) {
  const head = w.addStack();
  head.centerAlignContent();
  addText(head, m.name, Font.boldSystemFont(17), C.text);
  head.addSpacer();
  addText(head, when, Font.systemFont(9), C.muted);
  w.addSpacer(8);
  const row = w.addStack();
  tiles.next5(row, m, 98, 58, true);
  row.addSpacer(7);
  tiles.last24(row, m, 98, 58, true);
  row.addSpacer(7);
  tiles.morning(row, m, 98, 58, true);
  w.addSpacer(8);
  addBars(w, m.days.slice(0, 7), 308, 104);
  w.addSpacer(8);
  for (const d of m.days.slice(0, 5)) {
    const line = w.addStack();
    line.centerAlignContent();
    cell(line, 44, d.label, Font.semiboldSystemFont(12), C.text);
    cell(line, 40, `${d.fell && d.snow >= 0.5 ? '+' : ''}${fmt(d.fell && d.snow < 0.5 ? d.fell : d.snow)}`, Font.boldSystemFont(12), d.snow >= POWDER_DAY_IN ? C.big : d.fell && d.snow < 0.5 ? C.muted : C.text);
    const says = [
      d.fell ? (d.snow >= 0.5 ? `${fmt(d.fell)} already fell` : 'already fell') : d.n >= 0.5 ? `${fmt(d.n)} by 9 am` : '',
      d.q ? TYPE[d.q] : '',
      d.g >= 40 ? `gusts ${d.g} mph` : '',
    ].filter(Boolean).join(' · ');
    addText(line, says || 'Dry', Font.systemFont(11), C.muted);
    line.addSpacer();
    w.addSpacer(4);
  }
}

function list(w, ms, family, when) {
  const isSmall = family === 'small', isLarge = family === 'large';
  const cols = isSmall ? [['5 DAYS', (m) => m.next5]]
    : [['LAST 24H', (m) => m.last24?.inches], ['BY 9 AM', (m) => m.morning?.n], ['5 DAYS', (m) => m.next5]];
  const colW = isSmall ? 40 : 46;
  const head = w.addStack();
  addText(head, isSmall || isLarge ? 'Snow' : `Snow · ${when}`, Font.boldSystemFont(10), C.muted);
  head.addSpacer();
  for (const [label] of cols) cell(head, colW, label, Font.boldSystemFont(8), C.muted, true);
  if (isLarge) { head.addSpacer(10); cell(head, 76, '', Font.systemFont(8), C.muted); }
  w.addSpacer(5);
  for (const m of ms.slice(0, isLarge ? 9 : 5)) {
    const line = w.addStack();
    line.centerAlignContent();
    addText(line, m.name, Font.semiboldSystemFont(isSmall ? 11 : 13), C.text);
    line.addSpacer();
    for (const [, get] of cols) cell(line, colW, fmt(get(m)), Font.boldSystemFont(isSmall ? 11 : 13), get(m) >= POWDER_DAY_IN ? C.big : C.text, true);
    if (isLarge) { line.addSpacer(10); if (m.days.length) addBars(line, m.days.slice(0, 7), 76, 22, { labels: false }); }
    w.addSpacer(isLarge ? 9 : 4);
  }
  if (isLarge) { w.addSpacer(); addText(w, when, Font.systemFont(9), C.muted); }
}

async function build(family) {
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = [C.top, C.bottom];
  g.locations = [0, 1];
  w.backgroundGradient = g;
  w.setPadding(13, 14, 11, 14);
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  w.url = SITE;

  let up, resorts;
  try {
    [up, resorts] = await Promise.all([loadFile('upcoming.json', (d) => d?.resorts), loadFile('resorts.json', (d) => Array.isArray(d) && d.length)]);
  } catch (e) {
    addText(w, "Couldn't load the snow forecast.", Font.systemFont(12), C.muted);
    return w;
  }
  const param = (args.widgetParameter || 'purgatory').trim();
  const names = param.toLowerCase() === 'all' ? STARTER_LIST : param.split(',').filter((s) => s.trim());
  const found = names.map((n) => findResort(resorts, n)).filter(Boolean);
  if (!found.length) {
    addText(w, `No mountain called "${param}".`, Font.semiboldSystemFont(12), C.text);
    addText(w, 'Check the name in Edit Widget.', Font.systemFont(11), C.muted);
    return w;
  }
  const ms = found.map((r) => mountain(r, up.resorts[r.id]));
  const made = new Date(up.generated), old = Date.now() - made > 12 * 3600e3;
  const when = `${old ? `${made.toLocaleDateString([], { weekday: 'short' })} ` : ''}${made.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} forecast`;
  if (names.length > 1) list(w, ms, family, when);
  else {
    const m = ms[0];
    w.url = `${SITE}#${m.id}`;
    if (!m.days.length) {
      addText(w, m.name, Font.boldSystemFont(14), C.text);
      addText(w, 'No forecast right now.', Font.systemFont(12), C.muted);
    } else if (family === 'small') small(w, m);
    else if (family === 'large') large(w, m, when);
    else medium(w, m, when);
  }
  if (family !== 'small' && !(family === 'large' && names.length > 1)) w.addSpacer(); // that list ends in its own footer
  return w;
}

const family = ['small', 'large'].includes(config.widgetFamily) ? config.widgetFamily : 'medium';
const widget = await build(family);
if (config.runsInWidget) Script.setWidget(widget);
else if (family === 'small') await widget.presentSmall();
else if (family === 'large') await widget.presentLarge();
else await widget.presentMedium();
Script.complete();
