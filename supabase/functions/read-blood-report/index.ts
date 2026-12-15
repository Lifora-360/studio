// Studio: AI reading of a blood report, as a DRAFT for a Lifora doctor to check.
//
// POST { id } with the signed-in staff member's Supabase token. The function:
//   1. checks the caller is on the Studio list (is_studio_member), using THEIR token, so RLS still applies;
//   2. downloads the report from the private "blood-reports" bucket;
//   3. sends it to Claude and asks for a structured reading (values, flags, possible treatment, next steps);
//   4. saves the reading on the blood_reports row. The page polls the row until it is done.
//
// Secret needed (Supabase -> Edge Functions -> Secrets): ANTHROPIC_API_KEY.
// The patient's name is never stored by us or repeated in the reading; the report image itself still
// carries it, which is why only staff can open it.

import Anthropic from "npm:@anthropic-ai/sdk@1.21.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const MODEL = "claude-opus-5-5";
// medium keeps a typical 1-4 page report well inside the Edge Function time limit; raise to "high" on a paid plan.
const EFFORT = "medium" as const;

const ALLOWED_ORIGIN = /^(https:\/\/studio\.lifora360health\.com|https:\/\/lifora-studio[a-z0-9-]*\.vercel\.app|http:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?)$/;

function cors(origin: string | null) {
  const ok = origin && ALLOWED_ORIGIN.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin! : "https://studio.lifora360health.com",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const SYSTEM = `You help the doctors of Lifora, an online metabolic and lifestyle health clinic based in India, read patients' blood reports.
Your reader is a qualified doctor, never the patient. Everything you write is a draft the doctor will check, edit and sign before anything reaches the patient.

How to read the report:
- Extract every test result exactly as printed: test name, value, unit and the lab's own reference range. Never invent or "correct" a value. If a value is unreadable, say so and mark it unclear.
- Flag each result against the lab's printed range; if none is printed, use standard adult ranges (Indian lab conventions) and say that in the comment.
- Mark critically_low / critically_high only for values that usually need same-day action.
- Group results under the panel names the report uses (e.g. CBC, Lipid profile, Thyroid profile, HbA1c, LFT, KFT, Vitamin D).
- Do not write the patient's name anywhere in your answer. Age, sex, lab name and report date are fine.

How to advise:
- Write for a doctor: concise, clinical, specific. Give likely causes, then treatment options the doctor could consider, with typical adult doses where standard (Indian practice), and cautions or contraindications to check.
- Include lifestyle, diet and supplement measures where they fit Lifora's approach, but do not let them replace indicated medical treatment.
- Next steps: repeat or extra tests, with timing, and referrals where needed.
- List anything that needs urgent attention separately in urgent_flags. Empty if nothing is urgent.
- Say what you could not judge from the report alone (history, medicines, symptoms) in limitations.
- If the file is not a lab report or is unreadable, set readable to false, explain in quality_note and leave the lists empty.`;

const str = { type: "string" };
const strList = { type: "array", items: str };
const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const SCHEMA = obj({
  readable: { type: "boolean" },
  quality_note: str,
  report: obj({ lab: str, report_date: str, patient_age: str, patient_sex: str }),
  results: {
    type: "array",
    items: obj({
      panel: str,
      test: str,
      value: str,
      unit: str,
      reference_range: str,
      flag: { type: "string", enum: ["normal", "low", "high", "critically_low", "critically_high", "abnormal", "unclear"] },
      comment: str,
    }),
  },
  summary: str,
  key_findings: strList,
  possible_causes: strList,
  treatment_options: { type: "array", items: obj({ option: str, why: str, cautions: str }) },
  lifestyle: strList,
  next_steps: { type: "array", items: obj({ step: str, when: str }) },
  urgent_flags: strList,
  limitations: strList,
});

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get("origin")), "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return reply(401, { error: "Sign in first" });

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return reply(500, { error: "The AI key is not set up yet (ANTHROPIC_API_KEY)." });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });

  const { data: member, error: memberErr } = await db.rpc("is_studio_member");
  if (memberErr || member !== true) return reply(403, { error: "Not on the Studio list" });

  let id = "";
  try { id = String((await req.json()).id || ""); } catch { /* fall through */ }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply(400, { error: "Missing report id" });

  const { data: row, error: rowErr } = await db.from("blood_reports")
    .select("id, client_ref, context, file_path, file_type, status").eq("id", id).single();
  if (rowErr || !row) return reply(404, { error: "Report not found" });
  if (row.status === "reading") return reply(409, { error: "Already being read" });

  await db.from("blood_reports").update({ status: "reading", error: null }).eq("id", id);

  const work = (async () => {
    try {
      const { data: file, error: dlErr } = await db.storage.from("blood-reports").download(row.file_path);
      if (dlErr || !file) throw new Error("Could not open the uploaded file");
      const data = encodeBase64(new Uint8Array(await file.arrayBuffer()));

      const source = row.file_type === "application/pdf"
        ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }
        : { type: "image" as const, source: { type: "base64" as const, media_type: row.file_type as "image/jpeg" | "image/png" | "image/webp", data } };

      const note = row.context?.trim()
        ? `Doctor's notes about this patient (client ${row.client_ref}):\n${row.context.trim()}`
        : `Client ${row.client_ref}. No extra notes from the doctor.`;

      const client = new Anthropic({ apiKey });
      const stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: EFFORT, format: { type: "json_schema", schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: "user", content: [source, { type: "text", text: `${note}\n\nRead this blood report and draft your reading for the doctor.` }] }],
      });
      const msg = await stream.finalMessage();

      if (msg.stop_reason === "refusal") throw new Error("The AI declined to read this file.");
      if (msg.stop_reason === "max_tokens") throw new Error("The report was too long to read in one go.");
      const text = msg.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
      const result = JSON.parse(text);

      await db.from("blood_reports").update({ status: "done", result, model: msg.model, error: null }).eq("id", id);
    } catch (e) {
      const message = e instanceof Anthropic.APIError ? `AI service error (${e.status ?? "network"})` : (e as Error).message || "Reading failed";
      console.error("read-blood-report", id, e);
      await db.from("blood_reports").update({ status: "failed", error: message.slice(0, 300) }).eq("id", id);
    }
  })();

  // Keep working after replying, so a slow reading never hits the request timeout; the page polls the row.
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) { rt.waitUntil(work); return reply(202, { status: "reading" }); }
  await work;
  return reply(200, { status: "done" });
});
