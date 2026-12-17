// Edge Function "book-call": the only way a website visitor can book a first call.
// 1. Checks the Cloudflare Turnstile spam token (when TURNSTILE_SECRET is set) and a hidden honeypot field.
// 2. Calls book_first_call() with the service role (it validates, locks and prevents double booking).
// 3. Emails the visitor (no doctor name: Prakash wants visitors to see none) and the doctor, each with a calendar invite (when SMTP_USER and SMTP_PASS are set).
//
// Secrets: TURNSTILE_SECRET, SMTP_USER (e.g. admin@lifora360health.com), SMTP_PASS (Google app password),
// optional MAIL_FROM (default "Lifora <contact@lifora360health.com>"), optional TEAM_EMAIL (default contact@).
// Deploy with: supabase functions deploy book-call --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6";

const ALLOWED = [
  "https://lifora360health.com",
  "https://www.lifora360health.com",
  "https://lifora360health.prakash17bharathi.workers.dev",
];
const isAllowed = (o: string) => ALLOWED.includes(o) || /^https:\/\/[a-z0-9-]+-lifora360health\.prakash17bharathi\.workers\.dev$/.test(o) || /^http:\/\/localhost:\d+$/.test(o);

const MESSAGES: Record<string, string> = {
  bad_name: "Please write your first and last name.",
  bad_email: "That email address doesn't look right.",
  bad_whatsapp: "Please give your WhatsApp number with the country code.",
  bad_country: "Please tell us your country.",
  bad_help: "Please pick what you'd like help with.",
  already_booked: "You already have a call booked with us. Reply to its email or WhatsApp us to change it.",
  busy: "We're getting a lot of bookings right now. Please try again in a little while, or WhatsApp us.",
  slot_taken: "Someone just took that time. Please pick another.",
  spam: "We couldn't check that you're a person. Please refresh the page and try again.",
};

const MODE: Record<string, string> = {
  whatsapp: "Your doctor will call you on WhatsApp at this time.",
  phone: "Your doctor will phone you at this time.",
  meet: "Your doctor will send you a video call link before the call.",
};

function cors(origin: string) {
  return {
    "Access-Control-Allow-Origin": isAllowed(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Vary": "Origin",
  };
}

const json = (body: unknown, status: number, origin: string) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });

const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

async function turnstileOk(token: string, ip: string | null): Promise<boolean> {
  const secret = Deno.env.get("TURNSTILE_SECRET");
  if (!secret) return true; // not switched on yet
  if (!token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const d = await r.json().catch(() => ({}));
  return d.success === true;
}

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");

function invite(id: string, start: Date, end: Date, summary: string, description: string, organizer: string) {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Lifora//First call//EN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${id}@lifora360health.com`, `DTSTAMP:${icsDate(new Date())}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(summary)}`, `DESCRIPTION:${icsText(description)}`, `ORGANIZER;CN=Lifora:mailto:${organizer}`,
    "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:Lifora call in 15 minutes", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
}

const when = (d: Date, tz: string) => {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short" }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short" }).format(d);
  }
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function page(title: string, lines: string[]) {
  return `<!doctype html><html><body style="margin:0;background:#F4F0EC;font-family:Georgia,serif;color:#1c2b28">
<div style="max-width:520px;margin:0 auto;padding:40px 28px">
<p style="font:600 12px/1 Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#2E9469;margin:0 0 18px">Lifora</p>
<h1 style="font-weight:400;font-size:30px;line-height:1.2;margin:0 0 22px">${title}</h1>
${lines.map((l) => `<p style="font:16px/1.6 Arial,sans-serif;margin:0 0 14px">${l}</p>`).join("")}
<p style="font:13px/1.6 Arial,sans-serif;color:#6b7a76;margin:30px 0 0">Lifora · lifora360health.com</p>
</div></body></html>`;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);
  if (!isAllowed(origin)) return json({ error: "Not allowed" }, 403, origin);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400, origin); }

  // Honeypot: a hidden field people never see. Bots fill it; pretend all is well.
  if (clip(b.website, 200)) return json({ ok: true }, 200, origin);

  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  if (!(await turnstileOk(clip(b.token, 2048), ip))) return json({ error: MESSAGES.spam }, 400, origin);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("book_first_call", {
    p_doctor: clip(b.doctor, 20) || "any",
    p_starts_at: clip(b.starts_at, 40),
    p_first: clip(b.first_name, 60),
    p_last: clip(b.last_name, 60),
    p_email: clip(b.email, 120),
    p_whatsapp: clip(b.whatsapp, 30),
    p_country: clip(b.country, 60),
    p_help: clip(b.help_with, 80),
    p_tz: clip(b.tz, 64),
  });
  if (error || !data?.length) {
    const code = Object.keys(MESSAGES).find((k) => error?.message?.includes(k));
    if (!code) console.error("book_first_call failed", error?.message);
    return json({ error: code ? MESSAGES[code] : "Something went wrong. Please try again, or WhatsApp us." }, code ? 409 : 500, origin);
  }

  const bk = data[0];
  const start = new Date(bk.starts_at), end = new Date(bk.ends_at);
  const tz = clip(b.tz, 64) || "Asia/Kolkata";
  const first = clip(b.first_name, 60), last = clip(b.last_name, 60);
  const email = clip(b.email, 120).toLowerCase();
  const wa = "+" + clip(b.whatsapp, 30).replace(/[^0-9]/g, "");

  // Emails. A failure here never undoes the booking: the team still sees it in Studio.
  const user = Deno.env.get("SMTP_USER"), pass = Deno.env.get("SMTP_PASS");
  let emailed = false;
  if (user && pass) {
    try {
      const from = Deno.env.get("MAIL_FROM") ?? "Lifora <contact@lifora360health.com>";
      const team = Deno.env.get("TEAM_EMAIL") ?? "contact@lifora360health.com";
      const mail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
      const mode = MODE[bk.call_mode] ?? MODE.whatsapp;
      await mail.sendMail({
        from, to: email, replyTo: team,
        subject: `Your call with a Lifora doctor is booked`,
        text: `Hi ${first},\n\nYour first call with a Lifora doctor is booked for ${when(start, tz)}.\n${mode} We'll use ${wa}.\n\nNeed to change the time? Just reply to this email or message us on WhatsApp.\n\nLifora`,
        html: page(`Your booking with the doctor is done.`, [
          `Hi ${esc(first)},`,
          `<b>${esc(when(start, tz))}</b>`,
          `${esc(mode)} We'll use ${esc(wa)}.`,
          `Need to change the time? Just reply to this email or message us on WhatsApp.`,
        ]),
        icalEvent: { filename: "lifora-call.ics", method: "PUBLISH", content: invite(bk.booking_id, start, end, `Lifora call with a doctor`, mode, team) },
      });
      const to = [bk.doctor_email, team].filter(Boolean).join(", ");
      await mail.sendMail({
        from, to, replyTo: email,
        subject: `New first call: ${first} ${last}, ${when(start, "Asia/Kolkata")}`,
        text: `${first} ${last} booked a first call with ${bk.doctor_name}.\n\nWhen: ${when(start, "Asia/Kolkata")} (their time: ${when(start, tz)})\nWhatsApp: ${wa}\nEmail: ${email}\nCountry: ${clip(b.country, 60)}\nWants help with: ${clip(b.help_with, 80)}\n\nSee all bookings in Studio: https://studio.lifora360health.com/bookings/`,
        icalEvent: { filename: "lifora-call.ics", method: "PUBLISH", content: invite(bk.booking_id + "-doc", start, end, `Lifora first call: ${first} ${last}`, `WhatsApp ${wa} · ${clip(b.help_with, 80)}`, team) },
      });
      emailed = true;
    } catch (e) {
      console.error("booking email failed", (e as Error).message);
    }
  }

  return json({ ok: true, starts_at: bk.starts_at, ends_at: bk.ends_at, call_mode: bk.call_mode, emailed }, 200, origin);
});
