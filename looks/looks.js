// Test copy only: a bar on top that switches between the redesign looks (see looks.css).
// The choice is kept on this device, or set by ?look=blue|signs|poster|now in the address.
(() => {
  const LOOKS = { now: 'Now', blue: 'Big number', signs: 'Trail signs', poster: 'Ski poster' };
  const root = document.documentElement;
  const fromUrl = new URLSearchParams(location.search).get('look');
  let look = fromUrl;
  try { look = look || localStorage.getItem('look'); } catch {}
  if (!(look in LOOKS)) look = 'blue';
  const bar = document.createElement('div');
  bar.id = 'lookBar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Look');
  bar.innerHTML = Object.entries(LOOKS).map(([k, v]) => `<button data-look-pick="${k}">${v}</button>`).join('');
  const apply = () => {
    if (look === 'now') delete root.dataset.look; else root.dataset.look = look;
    bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lookPick === look));
  };
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    look = b.dataset.lookPick;
    try { localStorage.setItem('look', look); } catch {}
    apply();
    if (typeof applyTab === 'function') applyTab(); // redraw what depends on widths
  });
  document.body.prepend(bar);
  apply();
})();
