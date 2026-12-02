/* Studio sign-in gate.
   Every internal page loads this. The page stays hidden until the visitor is signed in AND is on the
   Studio list (payment_admins or studio_staff in Supabase). Sign in with an emailed one-tap link
   (any email address, including personal Gmail) or with the existing email and password.
   Google sign-in is built in but switched off until a Google OAuth client exists: set GOOGLE_ON to true.
   The public checkout (/pay/) does not load this file and stays open to clients. */
import { db } from './pay-config.js';

const GOOGLE_ON = false;
const root = document.documentElement;
const reveal = () => root.classList.remove('gating');

const GOOGLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"/></svg>';

function buildGate() {
  const base = new URL('../../', import.meta.url).href;
  const g = document.createElement('div');
  g.className = 'gate';
  g.innerHTML = `
    <div class="gate-card" role="dialog" aria-labelledby="gateTitle">
      <img src="${base}assets/img/emblem-sm.webp" alt="" width="44" height="41">
      <h1 id="gateTitle">Lifora Studio</h1>
      <p class="gate-sub">For the Lifora care team. Sign in to continue.</p>
      <form id="gateLink" novalidate>
        <label for="gateLinkEmail">Your email</label>
        <input id="gateLinkEmail" type="email" autocomplete="email" inputmode="email" required>
        <button class="btn btn-primary" type="submit">Email me a sign-in link</button>
      </form>
      <p class="gate-sent" id="gateSent" hidden></p>
      ${GOOGLE_ON ? `<button type="button" class="btn btn-line gate-google" id="gateGoogle">${GOOGLE}<span>Sign in with Google</span></button>` : ''}
      <button type="button" class="gate-link" id="gatePwToggle">Use email and password instead</button>
      <form id="gatePw" hidden novalidate>
        <label for="gateEmail">Email</label>
        <input id="gateEmail" type="email" autocomplete="username" required>
        <label for="gatePass">Password</label>
        <input id="gatePass" type="password" autocomplete="current-password" required>
        <button class="btn btn-primary" type="submit">Sign in</button>
      </form>
      <p class="gate-err" id="gateErr" role="alert"></p>
    </div>`;
  document.body.appendChild(g);
  return g;
}

function signedInChip(client, email) {
  if (!document.querySelector('[data-gate-chip]')) return;
  const host = document.querySelector('[data-gate-chip]');
  host.innerHTML = '';
  const who = document.createElement('span'); who.textContent = email;
  const out = document.createElement('button'); out.type = 'button'; out.textContent = 'Sign out';
  out.addEventListener('click', async () => { await client.auth.signOut(); location.reload(); });
  host.append(who, out);
  host.hidden = false;
}

async function run() {
  const gate = buildGate();
  const err = gate.querySelector('#gateErr');
  const show = (msg) => { err.textContent = msg || ''; gate.classList.add('ready'); };

  let client;
  try { client = await db(); } catch { show('Couldn’t reach the server. Check the connection and reload.'); return; }

  // Google sends the visitor back with an error in the address if they cancel or something fails.
  const back = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
  const oauthErr = back.get('error_description');
  const { data: { session } } = await client.auth.getSession();
  // Tidy the address once supabase-js has read the sign-in result from it.
  if (location.hash.includes('access_token') || oauthErr) {
    const q = new URLSearchParams(location.search);
    ['error', 'error_code', 'error_description', 'code'].forEach((k) => q.delete(k));
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));
  }

  if (session) {
    const { data: role, error } = await client.rpc('studio_role');
    if (!error && role) { gate.remove(); reveal(); signedInChip(client, session.user.email); return; }
    await client.auth.signOut();
    show(error ? 'Couldn’t check your access. Reload to try again.'
      : `${session.user.email} isn’t on the Studio list yet. Ask an admin to add this email, then sign in again.`);
  } else {
    show(oauthErr ? 'That sign-in link didn’t work (' + oauthErr + '). Links work once and expire after an hour: ask for a new one.' : '');
  }

  const here = location.origin + location.pathname + location.search;
  gate.querySelector('#gateLink').addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    const email = gate.querySelector('#gateLinkEmail').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err.textContent = 'Enter a valid email address.'; return; }
    const btn = e.currentTarget.querySelector('button'); btn.disabled = true;
    const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: here, shouldCreateUser: true } });
    btn.disabled = false;
    if (error) {
      err.textContent = /rate|seconds/i.test(error.message) ? 'Too many links asked for just now. Wait a minute and try again.' : error.message;
      return;
    }
    const sent = gate.querySelector('#gateSent');
    sent.textContent = `Check ${email} for a sign-in link from Lifora and tap it. You can close this tab. If it isn’t there in a minute, look in Spam.`;
    sent.hidden = false; e.currentTarget.hidden = true;
  });
  if (GOOGLE_ON) gate.querySelector('#gateGoogle').addEventListener('click', async () => {
    err.textContent = '';
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: here, queryParams: { prompt: 'select_account' } }
    });
    if (error) err.textContent = error.message;
  });
  gate.querySelector('#gatePwToggle').addEventListener('click', (e) => {
    gate.querySelector('#gatePw').hidden = false; e.currentTarget.hidden = true; gate.querySelector('#gateEmail').focus();
  });
  gate.querySelector('#gatePw').addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    const { error } = await client.auth.signInWithPassword({ email: gate.querySelector('#gateEmail').value.trim(), password: gate.querySelector('#gatePass').value });
    if (error) { err.textContent = error.message; return; }
    location.reload();
  });
}

run();
