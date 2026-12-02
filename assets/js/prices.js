import { $, toast, dynamicButton } from './common.js';
import { db, money } from './pay-config.js';
import { withLogoLoader } from './logo-loader.js';

/* Admin-only: edit the original (cost) and client price of every catalogue item.
   The database only lets an admin change these two columns. */
let client = null, items = [];
const edits = new Map();            // id -> { cost_price?, client_price? }
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const bottleLabel = (r) => r.unit === 'pack' || !r.per_pack ? 'Pack' : `${r.per_pack} ${r.unit === 'sprays' ? 'sprays' : 'tablets'}`;
const valueOf = (r, k) => (edits.get(r.id) && k in edits.get(r.id) ? edits.get(r.id)[k] : Number(r[k]));
const fmt = (n) => (Number.isFinite(n) ? String(+n.toFixed(2)) : '');

function marginText(r) {
  const cost = valueOf(r, 'cost_price'), price = valueOf(r, 'client_price');
  if (!(price > 0)) return { text: '–', low: false };
  const m = ((price - cost) / price) * 100;
  return { text: `${money(price - cost)} · ${Math.round(m)}%`, low: price <= cost };
}

function render() {
  const tb = $('rows'); tb.innerHTML = '';
  let last = '';
  items.forEach((r) => {
    const tr = el('tr'); tr.dataset.name = r.name.toLowerCase();
    const first = r.name !== last; last = r.name;
    if (first) tr.className = 'first';
    const name = el('td', 'name', first ? r.name : '');
    if (first && r.timing) name.appendChild(el('small', null, r.timing));
    tr.append(name, el('td', 'pack', `${r.pack} list · ${bottleLabel(r)}`));
    const mg = el('td', 'num margin');
    ['cost_price', 'client_price'].forEach((k) => {
      const td = el('td', 'num');
      const inp = el('input'); inp.type = 'number'; inp.inputMode = 'decimal'; inp.min = '0'; inp.step = '1';
      inp.value = fmt(valueOf(r, k));
      inp.setAttribute('aria-label', `${r.name}, ${r.pack} list, ${k === 'cost_price' ? 'original' : 'client'} price`);
      inp.classList.toggle('changed', edits.has(r.id) && k in edits.get(r.id));
      inp.addEventListener('input', () => {
        const v = inp.value.trim() === '' ? NaN : Number(inp.value);
        inp.classList.toggle('bad', !(v >= 0));
        const e = edits.get(r.id) || {};
        if (v >= 0 && v !== Number(r[k])) e[k] = v; else delete e[k];
        if (Object.keys(e).length) edits.set(r.id, e); else edits.delete(r.id);
        inp.classList.toggle('changed', k in e);
        const m = marginText(r); mg.textContent = m.text; mg.classList.toggle('low', m.low);
        updateBar();
      });
      td.appendChild(inp); tr.appendChild(td);
    });
    const m = marginText(r); mg.textContent = m.text; mg.classList.toggle('low', m.low);
    tr.appendChild(mg);
    tb.appendChild(tr);
  });
  filter();
}

function filter() {
  const q = $('q').value.trim().toLowerCase();
  let shown = new Set();
  $('rows').querySelectorAll('tr').forEach((tr) => {
    const hit = !q || (tr.dataset.name || '').includes(q);
    tr.classList.toggle('hidden-by-search', !hit);
    if (hit && tr.dataset.name) shown.add(tr.dataset.name);
  });
  $('count').textContent = `${shown.size} supplement${shown.size === 1 ? '' : 's'}`;
}

function updateBar() {
  const n = edits.size;
  const bad = document.querySelector('.ptable input.bad');
  $('savebar').hidden = !n && !bad;
  $('status').textContent = bad ? 'Fix the price marked in red.' : `${n} price row${n === 1 ? '' : 's'} changed`;
  $('saveBtn').disabled = !!bad || !n;
}

async function load() {
  const host = $('loadingCell'); host.className = 'logo-loader-host';
  const { data, error } = await withLogoLoader(host,
    client.from('supplement_catalogue').select('id,name,pack,unit,per_pack,timing,cost_price,client_price,sort').order('sort').order('name').order('pack'),
    { size: 64, ariaLabel: 'Loading prices' });
  if (error) { $('rows').innerHTML = ''; const tr = el('tr'); const td = el('td', null, 'Couldn’t load prices: ' + error.message); td.colSpan = 5; tr.appendChild(td); $('rows').appendChild(tr); return; }
  // Keep each supplement's 30s and 60s rows together.
  const order = new Map();
  (data || []).forEach((r) => { if (!order.has(r.name)) order.set(r.name, order.size); });
  items = (data || []).sort((a, b) => order.get(a.name) - order.get(b.name) || a.pack.localeCompare(b.pack));
  render(); updateBar();
}

async function save() {
  const btn = dynamicButton($('saveBtn')); btn.busy('Saving');
  const failed = [];
  for (const [id, e] of edits) {
    const { error } = await client.from('supplement_catalogue').update(e).eq('id', id).select('id').single();
    if (error) failed.push(items.find((r) => r.id === id)?.name || id);
    else { const r = items.find((x) => x.id === id); Object.assign(r, e); edits.delete(id); }
  }
  render(); updateBar();
  if (failed.length) { btn.reset(); toast(`Couldn’t save: ${failed.join(', ')}. Try again.`); }
  else { btn.flash('Saved'); toast('Prices saved. New bills use them from now on.'); }
}

async function enter() {
  const { data: role } = await client.rpc('studio_role');
  if (role !== 'admin') { $('signin').hidden = true; $('noAccess').hidden = false; return; }
  $('signin').hidden = true; $('app').hidden = false;
  load();
}
async function boot() {
  try { client = await db(); } catch { $('signin').hidden = false; $('signinErr').textContent = 'Couldn’t reach the server. Reload to try again.'; return; }
  const { data: { session } } = await client.auth.getSession();
  if (session) enter(); else $('signin').hidden = false;
}
$('signin').addEventListener('submit', async (e) => {
  e.preventDefault(); $('signinErr').textContent = '';
  const { error } = await client.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
  if (error) { $('signinErr').textContent = error.message; return; }
  enter();
});
$('signout').addEventListener('click', async () => { await client.auth.signOut(); location.reload(); });
$('q').addEventListener('input', filter);
$('saveBtn').addEventListener('click', save);
$('undoBtn').addEventListener('click', () => { edits.clear(); render(); updateBar(); });
window.addEventListener('beforeunload', (e) => { if (edits.size) { e.preventDefault(); e.returnValue = ''; } });
boot();
