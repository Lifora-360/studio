import { $, fontsReady, safePart, downloadBlob, shareBlob, canShareFiles, toast, loadScript, ICON, dynamicButton, frameScheduler } from './common.js';
import { db, money } from './pay-config.js';
import { costSheetPage, sheetTotals, SUPPLIER } from './costsheet.js';
import { counter } from './counter.js';
import { sectionRail } from './rail.js';
import { withLogoLoader } from './logo-loader.js';
let sumUi = null;

/* Admin-only: every supplement order's cost sheet, editable, then sent to the supply chain. */
const PAGE_W = 1024;
let client = null, orders = [], current = null, draft = null, dirty = false;
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const fmtDate = (v) => (v ? new Date(String(v).slice(0, 10) + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };
const clone = (o) => JSON.parse(JSON.stringify(o));

function fit() {
  const stage = $('stage'), pages = $('pagesRoot'), scaler = $('scaler');
  const cs = getComputedStyle(stage);
  const s = Math.min(1, (stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) / PAGE_W);
  pages.style.transform = `scale(${s})`;
  scaler.style.width = PAGE_W * s + 'px';
  scaler.style.height = pages.offsetHeight * s + 'px';
}

/* ---------- preview + summary follow the draft ---------- */
const redraw = frameScheduler(() => {
  if (!draft) return;
  $('pagesRoot').innerHTML = '';
  $('pagesRoot').appendChild(costSheetPage(draft));
  const s = sheetTotals(draft);
  if (!sumUi) {
    // Built once; the amounts roll when they change.
    const sum = $('sum'); sum.innerHTML = '';
    const line = (label, prefix, cls) => { const d = el('div', cls); const k = el('span', null, label); const v = el('span'); d.append(k, v); sum.appendChild(d); return { k, c: counter(v, { prefix, grouping: 'indian' }) }; };
    sumUi = { total: line('Total at cost', '₹'), commission: line('Commission', '− ₹'), delivery: line('Delivery fee', '+ ₹'), net: line('Net payable', '₹', 'net') };
  }
  const dec = (v) => ({ decimals: Number(v) % 1 ? 2 : 0 });
  sumUi.total.c.set(s.total, dec(s.total));
  sumUi.commission.k.textContent = `Commission (${s.pct}%)`; sumUi.commission.c.set(s.commission, dec(s.commission));
  sumUi.delivery.c.set(s.delivery, dec(s.delivery));
  sumUi.net.c.set(s.net, dec(s.net));
  $('status').textContent = `${draft.client_name}, bill ${draft.bill_no}, net payable ${money(s.net)}`;
  $('dirty').hidden = !dirty;
  fit();
});
function touch() { dirty = true; redraw(); }

/* ---------- editor ---------- */
// The supplement list from the Prices page (admin can read cost prices).
// catalogue: name -> { '30s'?: row, '60s'?: row }, in the Prices page order.
let catalogue = new Map();
const CUSTOM = '__custom__';
const packLabelOf = (c) => (!c ? '' : c.unit === 'sprays' ? `${c.per_pack} sprays` : c.unit === 'pack' || !c.per_pack ? 'Pack' : `${c.per_pack} tablets`);
const packsOf = (name) => catalogue.get(name) || null;
// Default bottle size: 60s when it has a price, otherwise the only size there is.
const defaultPack = (packs) => (packs['60s'] ? '60s' : '30s');
// The 30s/60s switch only shows when both sizes have a price and they actually differ.
const hasSwitch = (packs) => !!(packs && packs['30s'] && packs['60s']) &&
  (packs['30s'].per_pack !== packs['60s'].per_pack || Number(packs['30s'].cost_price) !== Number(packs['60s'].cost_price));
const inCatalogue = (it) => it.pack !== 'custom' && !!(packsOf(it.name) || {})[it.pack];
function applyPack(it, pack) {
  const c = packsOf(it.name)[pack];
  Object.assign(it, { pack, label: packLabelOf(c), cost: Number(c.cost_price), client: Number(c.client_price) });
}
async function loadCatalogue() {
  const { data, error } = await client.from('supplement_catalogue')
    .select('name,pack,unit,per_pack,cost_price,client_price,sort,active').eq('active', true).order('sort').order('name').order('pack');
  if (error) { toast('Couldn’t load the supplement list: ' + error.message); return; }
  catalogue = new Map();
  // A size priced at ₹0 on the Prices page means it isn't sold in that size.
  (data || []).filter((r) => Number(r.cost_price) > 0).forEach((r) => { if (!catalogue.has(r.name)) catalogue.set(r.name, {}); catalogue.get(r.name)[r.pack] = r; });
}

// A saved item whose bottle size is no longer sold moves to the size that is, at today's cost.
function refreshSizes() {
  let moved = [];
  draft.items.forEach((it) => {
    const packs = it.pack !== 'custom' && packsOf(it.name);
    if (packs && !packs[it.pack]) { applyPack(it, defaultPack(packs)); moved.push(`${it.name} (${it.pack})`); }
  });
  return moved;
}
function renderItems() {
  const ul = $('items'); ul.innerHTML = '';
  draft.items.forEach((it, i) => {
    const li = el('li', 'cs-item');
    const custom = !inCatalogue(it) && (it.pack === 'custom' || String(it.name || '').trim() !== '' || it._custom);
    const box = (cls, label, id) => { const w = el('div', cls); const l = el('label', null, label); if (id) l.htmlFor = id; w.appendChild(l); return w; };

    // Item: pick from the supplement list, or type something that isn't in it.
    const itemBox = box('cs-pick', 'Item', `it-name-${i}`);
    const sel = el('select'); sel.id = `it-name-${i}`;
    const ph = el('option', null, 'Choose a supplement'); ph.value = ''; ph.disabled = true; sel.appendChild(ph);
    catalogue.forEach((_, name) => { const o = el('option', null, name); o.value = name; sel.appendChild(o); });
    const other = el('option', null, 'Something not in the list'); other.value = CUSTOM; sel.appendChild(other);
    sel.value = custom ? CUSTOM : inCatalogue(it) ? it.name : '';
    sel.addEventListener('change', () => {
      if (sel.value === CUSTOM) { Object.assign(it, { name: inCatalogue(it) ? '' : it.name, pack: 'custom', label: '', _custom: true }); }
      else { it.name = sel.value; delete it._custom; applyPack(it, defaultPack(packsOf(it.name))); }
      renderItems(); touch();
      if (sel.value === CUSTOM) { const n = document.getElementById(`it-custom-${i}`); n && n.focus(); }
    });
    itemBox.appendChild(sel);
    if (custom) {
      const inp = el('input'); inp.id = `it-custom-${i}`; inp.placeholder = 'Type the item name'; inp.value = it.name || '';
      inp.setAttribute('aria-label', 'Item name'); inp.autocomplete = 'off';
      inp.addEventListener('input', () => { it.name = inp.value; touch(); });
      itemBox.appendChild(inp);
    }

    // Bottle size: a 30s/60s switch only when both sizes have a price.
    const sizeBox = box('cs-size', 'Bottle');
    const packs = !custom && inCatalogue(it) ? packsOf(it.name) : null;
    if (hasSwitch(packs)) {
      const g = el('div', 'packs'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', 'Bottle size');
      ['30s', '60s'].forEach((p) => {
        const b = el('button', null, p); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(it.pack === p));
        b.title = packLabelOf(packs[p]);
        b.addEventListener('click', () => { if (it.pack === p) return; applyPack(it, p); renderItems(); touch(); });
        g.appendChild(b);
      });
      sizeBox.appendChild(g);
    } else if (packs) {
      sizeBox.appendChild(el('span', 'pack-only', packs['30s'] && packs['60s'] ? 'One size' : `${it.pack} only`));
    } else sizeBox.appendChild(el('span', 'pack-only', custom ? 'Custom' : '—'));

    const numBox = (label, key, attrs) => {
      const id = `it-${key}-${i}`; const w = box('cs-' + key, label, id);
      const inp = el('input'); inp.id = id; Object.assign(inp, attrs); inp.value = it[key] ?? '';
      if (key === 'cost') inp.classList.toggle('bad', !(Number(it.cost) > 0));
      inp.addEventListener('input', () => { it[key] = num(inp.value); if (key === 'cost') inp.classList.toggle('bad', !(it.cost > 0)); touch(); });
      w.appendChild(inp); return w;
    };
    const rm = el('button', 'linkbtn cs-rm', 'Remove'); rm.type = 'button';
    rm.addEventListener('click', () => { draft.items.splice(i, 1); renderItems(); touch(); });
    li.append(itemBox, rm, sizeBox,
      numBox('Qty', 'qty', { type: 'number', min: '0', step: '1', inputMode: 'numeric' }),
      numBox('Cost / bottle', 'cost', { type: 'number', min: '0', step: '0.01', inputMode: 'decimal' }));
    ul.appendChild(li);
  });
}
function open(o) {
  if (dirty && current && current.id !== o.id && !confirm('Discard unsaved changes to this cost sheet?')) return;
  current = o; draft = clone(o); dirty = false;
  draft.items = draft.items || [];
  if (draft.commission_pct == null) draft.commission_pct = 30;
  if (draft.delivery_fee == null) draft.delivery_fee = 0;
  $('eName').value = draft.client_name || ''; $('ePhone').value = draft.client_phone || ''; $('eAddress').value = draft.client_address || '';
  $('eDate').value = draft.bill_date ? String(draft.bill_date).slice(0, 10) : '';
  $('ePct').value = draft.commission_pct; $('eFee').value = draft.delivery_fee;
  const moved = refreshSizes();
  if (moved.length) { dirty = true; toast(`Updated to the size now sold: ${moved.join(', ')}. Save to keep it.`); }
  renderItems();
  $('editor').hidden = false;
  $('pdfBtn').disabled = false; $('shareBtn').disabled = false;
  document.querySelectorAll('.sheet').forEach((li) => li.setAttribute('aria-selected', String(li.dataset.id === o.id)));
  redraw();
}

async function save(e) {
  e && e.preventDefault();
  if (!draft) return;
  if (!draft.client_name.trim()) { toast('Add the client’s name.'); $('eName').focus(); return; }
  const items = draft.items.filter((i) => String(i.name || '').trim()).map(({ _custom, ...i }) => ({ ...i, name: String(i.name).trim(), qty: Math.trunc(num(i.qty)), cost: num(i.cost) }));
  const unnamed = draft.items.length - items.length;
  const noCost = items.filter((i) => !(i.cost > 0)).map((i) => i.name);
  if (unnamed && !confirm(`${unnamed} item${unnamed === 1 ? ' has' : 's have'} no name and will be left out. Save anyway?`)) return;
  if (noCost.length && !confirm(`No cost per bottle for ${noCost.join(', ')}. It will count as ₹0. Save anyway?`)) return;
  const b = dynamicButton($('saveBtn'), { full: true });
  b.busy('Saving');
  const s = sheetTotals({ ...draft, items });
  const patch = {
    client_name: draft.client_name.trim(), client_phone: (draft.client_phone || '').trim() || null,
    client_address: (draft.client_address || '').trim() || null, bill_date: draft.bill_date || null,
    items, cost_total: s.total, commission_pct: s.pct, delivery_fee: s.delivery,
    admin_edited: true, updated_at: new Date().toISOString()
  };
  const { data, error } = await client.from('supplement_orders').update(patch).eq('id', draft.id).select().single();
  if (error) { b.reset(); toast('Couldn’t save: ' + error.message); return; }
  const i = orders.findIndex((o) => o.id === data.id);
  orders[i] = data; current = data; draft = clone(data); dirty = false;
  renderItems(); renderList(); redraw();
  b.flash('Saved');
}

/* ---------- list ---------- */
function renderList() {
  const q = $('q').value.trim().toLowerCase();
  const list = $('list'); list.innerHTML = '';
  $('count').textContent = orders.length ? String(orders.length) : '';
  const shown = orders.filter((o) => !q || (o.client_name + ' ' + o.bill_no).toLowerCase().includes(q));
  if (!shown.length) { list.appendChild(el('li', 'empty', orders.length ? 'No match.' : 'No cost sheets yet. They appear here once a supplement bill is downloaded.')); return; }
  shown.forEach((o) => {
    const li = el('li', 'sheet'); li.dataset.id = o.id; li.tabIndex = 0; li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(current && current.id === o.id));
    const left = el('div'); left.append(el('b', null, o.client_name), el('div', 'sub', `${o.bill_no}, ${fmtDate(o.bill_date)}${o.admin_edited ? ', edited' : ''}`));
    const amt = el('div', 'amt', money(sheetTotals(o).net)); amt.appendChild(el('small', null, 'net payable'));
    li.append(left, amt);
    li.addEventListener('click', () => open(o));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(o); } });
    list.appendChild(li);
  });
}
async function load() {
  const list = $('list'); list.innerHTML = '';
  const host = el('li', 'logo-loader-host'); list.appendChild(host);
  const { data, error } = await withLogoLoader(host, client.from('supplement_orders').select('*').order('updated_at', { ascending: false }).limit(500), { size: 64, ariaLabel: 'Loading cost sheets' });
  host.remove();
  if (error) { $('list').innerHTML = ''; $('list').appendChild(el('li', 'empty', 'Couldn’t load cost sheets: ' + error.message)); return; }
  orders = data || [];
  renderList();
  if (orders[0]) open(orders[0]);
}

/* ---------- PDF ---------- */
const pdfName = () => `${SUPPLIER}_Cost_Sheet_${safePart(draft.client_name, 'Client')}_${draft.bill_no}.pdf`;
async function makePdf() {
  await Promise.all([loadScript('../vendor/html2canvas.min.js'), loadScript('../vendor/jspdf.umd.min.js')]);
  await fontsReady();
  const page = document.querySelector('#pagesRoot .page');
  document.body.classList.add('exporting');
  let canvas;
  try { canvas = await window.html2canvas(page, { scale: 2, backgroundColor: '#ffffff', logging: false }); }
  finally { document.body.classList.remove('exporting'); fit(); }
  const pdf = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  return pdf.output('blob');
}
function unsavedOk() { return !dirty || confirm('This cost sheet has unsaved changes. Use it as shown anyway? (Save first to keep the changes.)'); }
async function onPdf() {
  if (!draft || !unsavedOk()) return;
  const b = dynamicButton($('pdfBtn'));
  b.busy('Preparing');
  try { downloadBlob(await makePdf(), pdfName()); b.flash('Downloaded'); }
  catch (e) { console.error(e); b.reset(); toast('Couldn’t make the PDF. Try again.'); }
}
async function onShare() {
  if (!draft || !unsavedOk()) return;
  const b = dynamicButton($('shareBtn'));
  b.busy('Preparing');
  try {
    const blob = await makePdf();
    const r = await shareBlob(blob, pdfName(), `${SUPPLIER} cost sheet`);
    if (r === 'shared') b.flash('Sent');
    else if (r === 'unsupported') { downloadBlob(blob, pdfName()); b.flash('Downloaded'); }
    else b.reset();
  } catch (e) { console.error(e); b.reset(); toast('Couldn’t make the PDF. Try again.'); }
}

/* ---------- boot ---------- */
async function enter() {
  const { data: role } = await client.rpc('studio_role');
  if (role !== 'admin') { $('signin').hidden = true; $('noAccess').hidden = false; return; }
  $('signin').hidden = true; $('app').hidden = false;
  sectionRail($('rail'), [
    { label: 'Saved', el: $('secSaved') }, { label: 'Delivery', el: $('secDelivery') },
    { label: 'Items', el: $('secItems') }, { label: 'Commission', el: $('secMoney') }
  ]);
  await loadCatalogue();
  load();
}
async function boot() {
  document.querySelectorAll('[data-icon]').forEach((n) => { n.outerHTML = ICON[n.dataset.icon]; });
  if (canShareFiles('application/pdf')) $('shareBtn').hidden = false;
  new ResizeObserver(fit).observe($('stage'));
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
$('q').addEventListener('input', renderList);
$('eName').addEventListener('input', () => { draft.client_name = $('eName').value; touch(); });
$('ePhone').addEventListener('input', () => { draft.client_phone = $('ePhone').value; touch(); });
$('eAddress').addEventListener('input', () => { draft.client_address = $('eAddress').value; touch(); });
$('eDate').addEventListener('input', () => { draft.bill_date = $('eDate').value; touch(); });
$('ePct').addEventListener('input', () => { draft.commission_pct = Math.min(100, num($('ePct').value)); touch(); });
$('eFee').addEventListener('input', () => { draft.delivery_fee = num($('eFee').value); touch(); });
$('addItem').addEventListener('click', () => { draft.items.push({ name: '', pack: '', label: '', qty: 1, cost: 0, client: 0 }); renderItems(); touch(); const n = document.querySelectorAll('.cs-item select'); n[n.length - 1] && n[n.length - 1].focus(); });
$('editor').addEventListener('submit', save);
$('pdfBtn').addEventListener('click', onPdf);
$('shareBtn').addEventListener('click', onShare);
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
boot();
