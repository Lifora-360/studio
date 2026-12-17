/* First-call bookings from the website: list, status, weekly hours, leave and settings.
   gate.js keeps the page hidden until the visitor is signed in and on the Studio list.
   All tables are staff-only through row level security (migration 20261217_first_call_bookings). */
import { $, toast } from './common.js';
import { db } from './pay-config.js';

const TZ = 'Asia/Kolkata';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
let client, doctors = [], bookings = [], hours = [], off = [], filter = 'upcoming';

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const ist = (d, o) => new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...o }).format(new Date(d));
const when = (d) => ist(d, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + ist(d, { hour: 'numeric', minute: '2-digit', hour12: true });
const docName = (id) => (doctors.find((d) => d.id === id) || {}).name || id;
const hm = (t) => String(t).slice(0, 5);
// <input type="datetime-local"> holds India time; turn it into an ISO instant (India has no daylight saving).
const fromLocal = (v) => v ? new Date(v + ':00+05:30').toISOString() : null;

/* ---------- bookings ---------- */
function visible() {
  const now = Date.now(), q = $('bkSearch').value.trim().toLowerCase();
  return bookings.filter((b) => {
    const t = new Date(b.starts_at).getTime();
    const ok = filter === 'cancelled' ? b.status === 'cancelled'
      : filter === 'upcoming' ? b.status === 'booked' && t + 3600e3 > now
      : b.status !== 'cancelled' && (b.status !== 'booked' || t + 3600e3 <= now);
    if (!ok) return false;
    return !q || [b.first_name, b.last_name, b.email, b.whatsapp, b.country].join(' ').toLowerCase().includes(q);
  }).sort((a, b) => filter === 'upcoming' ? new Date(a.starts_at) - new Date(b.starts_at) : new Date(b.starts_at) - new Date(a.starts_at));
}

async function setStatus(b, status, btn) {
  if (status === 'cancelled' && !confirm(`Cancel ${b.first_name}'s call on ${when(b.starts_at)}? The time opens up again on the website. Let them know on WhatsApp.`)) return;
  btn.disabled = true;
  const { error } = await client.from('bookings').update({ status }).eq('id', b.id);
  btn.disabled = false;
  if (error) { toast(error.message); return; }
  b.status = status; renderBookings();
  toast(status === 'cancelled' ? 'Call cancelled' : status === 'done' ? 'Marked done' : status === 'no_show' ? 'Marked no-show' : 'Back to booked');
}

async function saveNote(b, input) {
  const v = input.value.trim().slice(0, 500);
  if (v === (b.staff_note || '')) return;
  const { error } = await client.from('bookings').update({ staff_note: v || null }).eq('id', b.id);
  if (error) { toast(error.message); return; }
  b.staff_note = v; toast('Note saved');
}

function waLink(b) {
  const text = `Hello ${b.first_name}, this is Lifora about your call with ${docName(b.doctor_id)} on ${when(b.starts_at)} (India time).`;
  return `https://wa.me/${b.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

function renderBookings() {
  const list = $('bkList'); list.textContent = '';
  const rows = visible();
  const up = bookings.filter((b) => b.status === 'booked' && new Date(b.starts_at) > new Date()).length;
  $('bkCount').textContent = up ? `${up} upcoming` : '';
  if (!rows.length) { list.append(el('p', 'bk-empty', filter === 'upcoming' ? 'No upcoming calls yet.' : 'Nothing here.')); return; }
  let lastDay = '';
  rows.forEach((b) => {
    const day = ist(b.starts_at, { weekday: 'long', day: 'numeric', month: 'long' });
    if (day !== lastDay) { list.append(el('h3', 'bk-day', day)); lastDay = day; }
    const card = el('article', 'bk-row');
    const time = el('div', 'bk-time');
    time.append(el('strong', null, ist(b.starts_at, { hour: 'numeric', minute: '2-digit', hour12: true })), el('span', null, docName(b.doctor_id)));
    const who = el('div', 'bk-who');
    const name = el('strong', null, `${b.first_name} ${b.last_name}`);
    if (b.status !== 'booked') name.append(el('span', `chip ${b.status === 'done' ? 'paid' : 'expired'}`, b.status === 'no_show' ? 'No-show' : b.status[0].toUpperCase() + b.status.slice(1)));
    const meta = el('p', null, `${b.help_with} · ${b.country}${b.visitor_tz && b.visitor_tz !== TZ ? ` · their time ${new Intl.DateTimeFormat('en-GB', { timeZone: b.visitor_tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(b.starts_at))}` : ''}`);
    const links = el('p', 'bk-links');
    const wa = el('a', null, b.whatsapp); wa.href = waLink(b); wa.target = '_blank'; wa.rel = 'noopener';
    const em = el('a', null, b.email); em.href = `mailto:${b.email}`;
    links.append(wa, em);
    const note = el('input', 'bk-note'); note.placeholder = 'Add a note'; note.maxLength = 500; note.value = b.staff_note || '';
    note.setAttribute('aria-label', `Note for ${b.first_name}`);
    note.addEventListener('change', () => saveNote(b, note));
    who.append(name, meta, links, note);
    const acts = el('div', 'bk-acts');
    const btn = (label, status, cls = 'btn btn-line') => { const x = el('button', cls, label); x.type = 'button'; x.addEventListener('click', () => setStatus(b, status, x)); acts.append(x); };
    if (b.status === 'booked') {
      if (new Date(b.starts_at) < new Date(Date.now() + 3600e3)) { btn('Done', 'done', 'btn btn-primary'); btn('No-show', 'no_show'); }
      btn('Cancel', 'cancelled', 'linkbtn');
    } else btn('Undo', 'booked', 'linkbtn');
    card.append(time, who, acts);
    list.append(card);
  });
}

document.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.f;
  document.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderBookings();
}));
$('bkSearch').addEventListener('input', renderBookings);

/* ---------- weekly hours ---------- */
function renderHours() {
  const box = $('hours'); box.textContent = '';
  doctors.forEach((d) => {
    const wrap = el('div', 'hr-doc');
    wrap.append(el('h3', null, d.name));
    ORDER.forEach((w) => {
      const row = el('div', 'hr-row');
      row.append(el('span', 'hr-day', DAYS[w].slice(0, 3)));
      const slots = el('div', 'hr-slots');
      hours.filter((h) => h.doctor_id === d.id && h.weekday === w).sort((a, b) => a.start_time.localeCompare(b.start_time)).forEach((h) => {
        const pill = el('span', 'hr-pill', `${hm(h.start_time)}–${hm(h.end_time)}`);
        const x = el('button', null, '×'); x.type = 'button'; x.setAttribute('aria-label', `Remove ${DAYS[w]} ${hm(h.start_time)} to ${hm(h.end_time)}`);
        x.addEventListener('click', async () => {
          const { error } = await client.from('booking_hours').delete().eq('id', h.id);
          if (error) return toast(error.message);
          hours = hours.filter((y) => y.id !== h.id); renderHours();
        });
        pill.append(x); slots.append(pill);
      });
      const add = el('button', 'hr-add', '+ add'); add.type = 'button';
      add.addEventListener('click', () => addRange(d, w, slots, add));
      slots.append(add);
      row.append(slots);
      wrap.append(row);
    });
    box.append(wrap);
  });
}

function addRange(d, w, slots, addBtn) {
  addBtn.hidden = true;
  const f = el('span', 'hr-new');
  const a = el('input'); a.type = 'time'; a.value = '10:00'; a.step = 900;
  const b = el('input'); b.type = 'time'; b.value = '13:00'; b.step = 900;
  const ok = el('button', 'btn btn-primary', 'Add'); ok.type = 'button';
  const no = el('button', 'linkbtn', 'Cancel'); no.type = 'button';
  no.addEventListener('click', () => { f.remove(); addBtn.hidden = false; });
  ok.addEventListener('click', async () => {
    if (!a.value || !b.value || b.value <= a.value) return toast('End time must be after the start time');
    const { data, error } = await client.from('booking_hours').insert({ doctor_id: d.id, weekday: w, start_time: a.value, end_time: b.value }).select().single();
    if (error) return toast(error.message);
    hours.push(data); renderHours(); toast(`${d.name}: ${DAYS[w]} ${a.value}–${b.value} added`);
  });
  f.append(a, el('span', null, 'to'), b, ok, no);
  slots.append(f);
}

/* ---------- leave ---------- */
function renderOff() {
  const ul = $('offList'); ul.textContent = '';
  off.filter((o) => new Date(o.ends_at) > new Date()).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)).forEach((o) => {
    const li = el('li');
    li.append(el('span', null, `${docName(o.doctor_id)}: ${when(o.starts_at)} to ${when(o.ends_at)}${o.note ? ` · ${o.note}` : ''}`));
    const x = el('button', 'linkbtn', 'Remove'); x.type = 'button';
    x.addEventListener('click', async () => {
      const { error } = await client.from('booking_time_off').delete().eq('id', o.id);
      if (error) return toast(error.message);
      off = off.filter((y) => y.id !== o.id); renderOff();
    });
    li.append(x); ul.append(li);
  });
}
$('offForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('offErr').textContent = '';
  const s = fromLocal($('offFrom').value), t = fromLocal($('offTo').value);
  if (!s || !t || t <= s) { $('offErr').textContent = 'Pick a start and an end after it.'; return; }
  const { data, error } = await client.from('booking_time_off').insert({ doctor_id: $('offDoc').value, starts_at: s, ends_at: t, note: $('offNote').value.trim() || null }).select().single();
  if (error) { $('offErr').textContent = error.message; return; }
  off.push(data); renderOff(); e.target.reset(); toast('Time blocked');
});

/* ---------- settings ---------- */
function renderSettings(s) {
  $('sLen').value = s.slot_minutes; $('sGap').value = s.gap_minutes; $('sAhead').value = s.days_ahead; $('sNotice').value = s.min_notice_hours; $('sMode').value = s.call_mode;
  const box = $('docSettings'); box.textContent = '';
  doctors.forEach((d) => {
    const row = el('div', 'set-doc');
    row.append(el('strong', null, d.name));
    const em = el('input'); em.type = 'email'; em.placeholder = 'Email for booking alerts'; em.value = d.alert_email || ''; em.dataset.doc = d.id; em.className = 'set-email';
    em.setAttribute('aria-label', `${d.name} alert email`);
    const lab = el('label', 'set-on'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = d.active; cb.dataset.doc = d.id; cb.className = 'set-active';
    lab.append(cb, document.createTextNode(' Takes bookings'));
    row.append(em, lab); box.append(row);
  });
  $('offDoc').textContent = '';
  doctors.forEach((d) => { const o = el('option', null, d.name); o.value = d.id; $('offDoc').append(o); });
}
$('setForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('setErr').textContent = '';
  const s = { slot_minutes: +$('sLen').value, gap_minutes: +$('sGap').value, days_ahead: +$('sAhead').value, min_notice_hours: +$('sNotice').value, call_mode: $('sMode').value };
  const { error } = await client.from('booking_settings').update(s).eq('id', true);
  if (error) { $('setErr').textContent = error.message; return; }
  for (const d of doctors) {
    const email = document.querySelector(`.set-email[data-doc="${d.id}"]`).value.trim() || null;
    const active = document.querySelector(`.set-active[data-doc="${d.id}"]`).checked;
    if (email === (d.alert_email || null) && active === d.active) continue;
    const r = await client.from('booking_doctors').update({ alert_email: email, active }).eq('id', d.id);
    if (r.error) { $('setErr').textContent = `${d.name}: ${r.error.message}`; return; }
    d.alert_email = email; d.active = active;
  }
  toast('Settings saved');
});

/* ---------- load ---------- */
async function load() {
  const [d, b, h, o, s] = await Promise.all([
    client.from('booking_doctors').select('*').order('sort'),
    client.from('bookings').select('*').gte('starts_at', new Date(Date.now() - 90 * 864e5).toISOString()).order('starts_at'),
    client.from('booking_hours').select('*'),
    client.from('booking_time_off').select('*'),
    client.from('booking_settings').select('*').eq('id', true).maybeSingle()
  ]);
  const err = [d, b, h, o, s].find((r) => r.error);
  if (err) { $('bkList').textContent = 'Couldn’t load bookings: ' + err.error.message; return; }
  doctors = d.data; bookings = b.data; hours = h.data; off = o.data;
  renderBookings(); renderHours(); renderOff(); if (s.data) renderSettings(s.data);
}

(async () => {
  client = await db();
  const { data: { session } } = await client.auth.getSession();
  if (session) load();
  else client.auth.onAuthStateChange((ev, sess) => { if (sess && ev === 'SIGNED_IN') load(); });
})();
