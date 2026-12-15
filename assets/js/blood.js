/* Blood report reader (staff only).
   Upload a lab report → private Supabase bucket → Edge Function "read-blood-report" asks Claude for a structured
   reading → saved on the blood_reports row → shown here as a DRAFT for the doctor to check and mark reviewed.
   All rendering uses textContent: AI output is never inserted as HTML. */
import { $, toast } from './common.js';
import { db } from './pay-config.js';

const BUCKET = 'blood-reports';
const MAX_BYTES = 15 * 1024 * 1024;
const IMG_MAX_SIDE = 2400;
const FLAG_TEXT = { normal: 'Normal', low: 'Low', high: 'High', critically_low: 'Critical low', critically_high: 'Critical high', abnormal: 'Abnormal', unclear: 'Unclear' };

let client = null, me = '', current = null, pollTimer = 0, picked = null;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null && text !== '') n.textContent = text; return n; };
const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/* ---------- picking a file ---------- */
async function toJpeg(file) {
  // Photos: shrink to a sensible size and convert (also turns iPhone HEIC into JPEG where the browser can decode it).
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('This photo type can’t be opened here. Export it as JPG and try again.');
  const k = Math.min(1, IMG_MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  return { blob, type: 'image/jpeg', ext: 'jpg' };
}

async function prepare(file) {
  if (file.size > MAX_BYTES) throw new Error('That file is over 15 MB.');
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return { blob: file, type: 'application/pdf', ext: 'pdf' };
  if (/^image\//.test(file.type) || /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) return toJpeg(file);
  throw new Error('Use a PDF or a photo (JPG, PNG).');
}

function setPicked(file) {
  picked = file || null;
  $('dropTitle').textContent = picked ? picked.name : 'Choose a PDF or photo';
  $('dropSub').textContent = picked ? `${(picked.size / 1048576).toFixed(1)} MB · tap to change` : 'or drop it here · PDF, JPG, PNG · up to 15 MB';
  $('drop').classList.toggle('has', !!picked);
}

/* ---------- list ---------- */
async function loadPast() {
  const { data, error } = await client.from('blood_reports')
    .select('id, created_at, client_ref, status, reviewed_at').order('created_at', { ascending: false }).limit(60);
  const ul = $('past'); ul.textContent = '';
  if (error) { ul.append(el('li', 'muted', 'Couldn’t load past reports.')); return; }
  $('pastCount').textContent = data.length ? String(data.length) : '';
  if (!data.length) { ul.append(el('li', 'muted', 'None yet.')); return; }
  for (const r of data) {
    const li = el('li');
    const b = el('button', 'past-item'); b.type = 'button';
    if (current && current.id === r.id) b.setAttribute('aria-current', 'true');
    b.append(el('b', '', r.client_ref), el('span', '', when(r.created_at)));
    const tag = r.status === 'done' ? (r.reviewed_at ? ['ok', 'Reviewed'] : ['draft', 'Draft']) : r.status === 'failed' ? ['bad', 'Failed'] : ['wait', 'Reading…'];
    b.append(el('i', 'tag ' + tag[0], tag[1]));
    b.addEventListener('click', () => open(r.id));
    li.append(b); ul.append(li);
  }
}

/* ---------- reading ---------- */
async function open(id) {
  clearTimeout(pollTimer);
  const { data, error } = await client.from('blood_reports').select('*').eq('id', id).single();
  if (error || !data) { toast('Couldn’t open that report.'); return; }
  current = data;
  render(data);
  document.querySelectorAll('.past-item').forEach((b) => b.removeAttribute('aria-current'));
  if (data.status === 'reading' || data.status === 'uploaded') pollTimer = setTimeout(() => open(id), 3000);
  else loadPast();
}

function section(title, cls) { const s = el('section', 'r-sec ' + (cls || '')); s.append(el('h3', '', title)); return s; }
function list(items, ordered) { const l = el(ordered ? 'ol' : 'ul'); items.forEach((t) => l.append(el('li', '', t))); return l; }

function render(r) {
  const root = $('reading'); root.textContent = '';
  const head = el('header', 'r-head');
  const left = el('div');
  left.append(el('p', 'r-kicker', `Client ${r.client_ref} · uploaded ${when(r.created_at)}`));
  left.append(el('h2', '', 'Blood report reading'));
  head.append(left);
  const tools = el('div', 'r-tools');
  const view = el('button', 'linkbtn', 'Open original'); view.type = 'button'; view.addEventListener('click', () => openOriginal(r));
  tools.append(view);
  if (r.status === 'done') { const cp = el('button', 'linkbtn', 'Copy as text'); cp.type = 'button'; cp.addEventListener('click', () => copyText(r)); tools.append(cp); }
  const del = el('button', 'linkbtn danger', 'Delete'); del.type = 'button';
  del.addEventListener('click', () => {
    if (del.dataset.armed) return remove(r);
    del.dataset.armed = '1'; del.textContent = 'Tap again to delete';
    setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; }, 4000);
  });
  tools.append(del);
  head.append(tools);
  root.append(head);

  if (r.status === 'reading' || r.status === 'uploaded') {
    const w = el('div', 'r-wait'); w.append(el('span', 'spin'), el('p', '', 'Reading the report. This usually takes under a minute; you can leave this page and come back.'));
    root.append(w); return;
  }
  if (r.status === 'failed') {
    const f = el('div', 'r-fail'); f.append(el('p', '', r.error || 'The reading failed.'));
    const again = el('button', 'btn btn-primary', 'Try again'); again.type = 'button'; again.addEventListener('click', () => startReading(r.id));
    f.append(again); root.append(f); return;
  }

  const x = r.result || {};
  const banner = el('p', 'r-draft', r.reviewed_at
    ? `Reviewed by ${r.reviewed_by || 'a doctor'} on ${when(r.reviewed_at)}. Still check values against the original before acting.`
    : 'AI draft for the doctor. Check every value against the original report before acting. Not for sending to the client as it is.');
  if (r.reviewed_at) banner.classList.add('ok');
  root.append(banner);

  if (x.readable === false) { root.append(el('p', 'r-fail', x.quality_note || 'The file could not be read as a lab report.')); }

  const meta = [x.report?.lab, x.report?.report_date && `Report date ${x.report.report_date}`, x.report?.patient_age && `Age ${x.report.patient_age}`, x.report?.patient_sex].filter(Boolean);
  if (meta.length) root.append(el('p', 'r-meta', meta.join(' · ')));
  if (x.quality_note && x.readable !== false) root.append(el('p', 'r-meta', x.quality_note));

  if (x.urgent_flags?.length) { const s = section('Needs urgent attention', 'urgent'); s.append(list(x.urgent_flags)); root.append(s); }
  if (x.summary) { const s = section('Summary'); s.append(el('p', '', x.summary)); root.append(s); }
  if (x.key_findings?.length) { const s = section('Key findings'); s.append(list(x.key_findings)); root.append(s); }

  if (x.results?.length) {
    const s = section('Values');
    const only = el('label', 'r-only'); const cb = el('input'); cb.type = 'checkbox'; only.append(cb, document.createTextNode(' Only out-of-range'));
    s.querySelector('h3').append(only);
    const t = el('table', 'r-table');
    const th = el('thead'); const hr = el('tr'); ['Test', 'Result', 'Range', ''].forEach((h) => hr.append(el('th', '', h))); th.append(hr); t.append(th);
    const tb = el('tbody'); let panel = null;
    for (const v of x.results) {
      if (v.panel && v.panel !== panel) { panel = v.panel; const pr = el('tr', 'panel'); const td = el('td', '', panel); td.colSpan = 4; pr.append(td); tb.append(pr); }
      const tr = el('tr', 'f-' + (v.flag || 'unclear'));
      const name = el('td'); name.append(el('span', '', v.test)); if (v.comment) name.append(el('small', '', v.comment));
      tr.append(name, el('td', 'num', [v.value, v.unit].filter(Boolean).join(' ')), el('td', 'rng', v.reference_range || ''), el('td', '', ''));
      tr.lastChild.append(el('i', 'flag', FLAG_TEXT[v.flag] || v.flag));
      tb.append(tr);
    }
    t.append(tb); s.append(t);
    cb.addEventListener('change', () => t.classList.toggle('only-off', cb.checked));
    root.append(s);
  }

  if (x.possible_causes?.length) { const s = section('Possible causes'); s.append(list(x.possible_causes)); root.append(s); }
  if (x.treatment_options?.length) {
    const s = section('Possible treatment');
    const l = el('ul', 'cards');
    x.treatment_options.forEach((o) => { const li = el('li'); li.append(el('b', '', o.option)); if (o.why) li.append(el('p', '', o.why)); if (o.cautions) li.append(el('p', 'caution', 'Check: ' + o.cautions)); l.append(li); });
    s.append(l); root.append(s);
  }
  if (x.lifestyle?.length) { const s = section('Diet and lifestyle'); s.append(list(x.lifestyle)); root.append(s); }
  if (x.next_steps?.length) {
    const s = section('Next steps'); const l = el('ol');
    x.next_steps.forEach((n) => { const li = el('li', '', n.step); if (n.when) li.append(el('span', 'when', ' · ' + n.when)); l.append(li); });
    s.append(l); root.append(s);
  }
  if (x.limitations?.length) { const s = section('What the AI couldn’t judge', 'quiet'); s.append(list(x.limitations)); root.append(s); }

  // Doctor's review
  const rv = section('Doctor’s review', 'review');
  const f = el('div', 'f');
  const ta = el('textarea'); ta.id = 'docNotes'; ta.maxLength = 5000; ta.placeholder = 'Your corrections, final plan, anything to change'; ta.value = r.doctor_notes || '';
  f.append(ta); rv.append(f);
  const save = el('button', 'btn btn-primary', r.reviewed_at ? 'Save notes' : 'Mark reviewed'); save.type = 'button';
  save.addEventListener('click', () => review(r, ta.value, save));
  rv.append(save);
  root.append(rv);
  root.append(el('p', 'r-model', `Read by ${r.model || 'AI'}.`));
}

function asText(r) {
  const x = r.result || {}; const L = [];
  L.push(`Blood report reading (AI draft${r.reviewed_at ? ', reviewed by ' + r.reviewed_by : ''}) · Client ${r.client_ref}`);
  if (x.summary) L.push('', x.summary);
  if (x.urgent_flags?.length) L.push('', 'URGENT:', ...x.urgent_flags.map((t) => '- ' + t));
  const off = (x.results || []).filter((v) => v.flag && v.flag !== 'normal');
  if (off.length) L.push('', 'Out of range:', ...off.map((v) => `- ${v.test}: ${v.value} ${v.unit || ''} (${FLAG_TEXT[v.flag] || v.flag}; range ${v.reference_range || 'n/a'})`));
  if (x.treatment_options?.length) L.push('', 'Possible treatment:', ...x.treatment_options.map((o) => `- ${o.option}${o.cautions ? ' (check: ' + o.cautions + ')' : ''}`));
  if (x.lifestyle?.length) L.push('', 'Diet and lifestyle:', ...x.lifestyle.map((t) => '- ' + t));
  if (x.next_steps?.length) L.push('', 'Next steps:', ...x.next_steps.map((n) => `- ${n.step}${n.when ? ' · ' + n.when : ''}`));
  if (r.doctor_notes) L.push('', 'Doctor’s notes:', r.doctor_notes);
  return L.join('\n');
}
async function copyText(r) {
  try { await navigator.clipboard.writeText(asText(r)); toast('Copied'); } catch { toast('Couldn’t copy'); }
}

async function openOriginal(r) {
  const w = window.open('', '_blank');
  const { data, error } = await client.storage.from(BUCKET).download(r.file_path);
  if (error || !data) { if (w) w.close(); toast('Couldn’t open the file.'); return; }
  const url = URL.createObjectURL(new Blob([data], { type: r.file_type }));
  if (w) w.location.href = url; else location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function review(r, notes, btn) {
  btn.disabled = true;
  const patch = { doctor_notes: notes.trim() || null };
  if (!r.reviewed_at) Object.assign(patch, { reviewed_by: me, reviewed_at: new Date().toISOString() });
  const { error } = await client.from('blood_reports').update(patch).eq('id', r.id);
  btn.disabled = false;
  if (error) { toast('Couldn’t save.'); return; }
  toast(r.reviewed_at ? 'Saved' : 'Marked reviewed');
  open(r.id);
}

async function remove(r) {
  await client.storage.from(BUCKET).remove([r.file_path]);
  const { error } = await client.from('blood_reports').delete().eq('id', r.id);
  if (error) { toast('Couldn’t delete.'); return; }
  current = null;
  const empty = el('div', 'empty'); empty.append(el('p', '', 'Deleted.'));
  $('reading').replaceChildren(empty);
  loadPast();
}

async function startReading(id) {
  const { error } = await client.functions.invoke('read-blood-report', { body: { id } });
  if (error) {
    let msg = error.message;
    try { const b = await error.context.json(); if (b && b.error) msg = b.error; } catch {}
    await client.from('blood_reports').update({ status: 'failed', error: msg }).eq('id', id);
  }
  open(id);
}

/* ---------- upload ---------- */
async function submit(e) {
  e.preventDefault();
  const err = $('upErr'); err.textContent = '';
  const ref = $('ref').value.trim();
  if (!picked) { err.textContent = 'Choose the report file first.'; return; }
  if (!ref) { err.textContent = 'Add a client code or initials.'; return; }
  const btn = $('upBtn'); btn.disabled = true; btn.textContent = 'Uploading…';
  try {
    const f = await prepare(picked);
    const id = crypto.randomUUID();
    const path = `${id}/report.${f.ext}`;
    const up = await client.storage.from(BUCKET).upload(path, f.blob, { contentType: f.type, upsert: false });
    if (up.error) throw new Error('Upload failed: ' + up.error.message);
    const ins = await client.from('blood_reports').insert({ id, client_ref: ref, context: $('ctx').value.trim() || null, file_path: path, file_type: f.type });
    if (ins.error) { await client.storage.from(BUCKET).remove([path]); throw new Error('Couldn’t save: ' + ins.error.message); }
    $('upForm').reset(); setPicked(null);
    current = { id }; await loadPast();
    startReading(id);
  } catch (x) {
    err.textContent = x.message || String(x);
  } finally {
    btn.disabled = false; btn.textContent = 'Read report';
  }
}

async function start() {
  client = await db();
  const { data: { session } } = await client.auth.getSession();
  if (!session) return;                       // gate.js shows the sign-in card
  me = session.user.email || '';
  $('file').addEventListener('change', (e) => setPicked(e.target.files[0]));
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) setPicked(f); });
  $('upForm').addEventListener('submit', submit);
  await loadPast();
  const id = new URLSearchParams(location.search).get('id');
  if (id) open(id);
}

start();
