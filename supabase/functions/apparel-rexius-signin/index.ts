// Rexius Apparel — apparel-rexius-signin Edge Function
//
// Signs someone in who opened Apparel from the Rexius app.
//
// The Rexius app opens the page with ?code=<one-time code>. The page sends the code here. This function:
//   1. sends it, server to server, to the Rexius app's sign-in service (header X-Auth-Code), which answers
//      with the employee it belongs to (see ../_shared/rexius.ts for the shape);
//   2. finds the ACTIVE Apparel user with that employee number (apparel.app_users.employee_id), whose login
//      carries the same number (app_metadata.rexius_emp_id, set by admin-users when an admin added them);
//   3. makes a one-time sign-in for that person's own login (admin generateLink, which sends no email) and
//      returns only its hashed token. The page redeems it with verifyOtp and has an ordinary Supabase session,
//      so row-level security, roles and who-did-what all work as with a password sign-in.
// Nobody is ever created here. Anyone an admin hasn't added gets the same refusal, whatever the reason, so the
// page can't be used to find out which employee numbers exist. The reason goes to the function's log.
//
// The Rexius app's token, code and projectKey are never kept, returned or logged.
//
// Request:  POST /functions/v1/apparel-rexius-signin   body: { "code": "<one-time code>" }
//           No Authorization header needed: the person isn't signed in yet.
// Response: 200 { token_hash, type }   or   { "error": "message" } with 400/401/403/405/500/502.
//
// Deployed with gateway JWT verification OFF (supabase/config.toml). Uses only SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY, which Supabase injects. No secrets of its own.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";
import { checkSignIn, cleanCode, parseRexiusReply, REXIUS_AUTH_URL, type AppUserRow } from "../_shared/rexius.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// Same origins as the other functions: the GitHub Pages site, plus APPAREL_EXTRA_ORIGINS for local testing.
const ALLOWED_ORIGINS = new Set<string>([
  "https://rexiusfleet.github.io",
  ...(Deno.env.get("APPAREL_EXTRA_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
]);

const NOT_ADDED = "You're signed in to the Rexius app, but you haven't been added to Apparel. Ask an Apparel admin to add you with your employee number.";
const REXIUS_FAILED = "The sign-in from the Rexius app didn't work or has expired. Open Apparel from the Rexius app again.";

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** Asks the Rexius app who the code belongs to. Only the employee number and name are kept. */
async function askRexius(code: string): Promise<{ empId: string; name: string }> {
  let res: Response;
  try {
    res = await fetch(REXIUS_AUTH_URL, {
      method: "POST",
      headers: { "X-Auth-Code": code, "Accept": "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error("apparel-rexius-signin: couldn't reach the Rexius app", (e as Error)?.name ?? "error");
    throw new HttpError(502, "Couldn't reach the Rexius app to check your sign-in. Try again in a minute.");
  }
  let body: unknown = null;
  try { body = await res.json(); } catch { /* handled below */ }
  const employee = res.ok ? parseRexiusReply(body) : null;
  if (!employee) {
    console.warn(`apparel-rexius-signin: the Rexius app refused or answered oddly (HTTP ${res.status})`);
    throw new HttpError(401, REXIUS_FAILED);
  }
  return employee;
}

/** The one-time sign-in for the Apparel user with this employee number, or the refusal. */
// deno-lint-ignore no-explicit-any
async function signInFor(admin: SupabaseClient<any, any, any>, empId: string): Promise<{ token_hash: string; type: string }> {
  const { data: rows, error } = await admin.from("app_users")
    .select("user_id, active").eq("employee_id", empId).limit(2);
  if (error) throw new HttpError(500, `Couldn't read Apparel's users: ${error.message}. Has the rexius_signin migration been run?`);
  const row = (rows?.[0] ?? null) as AppUserRow | null;

  let login = null;
  if (row) {
    const { data, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
    if (userErr && userErr.status !== 404) throw new HttpError(500, `Couldn't read the login: ${userErr.message}`);
    login = data?.user ?? null;
  }

  const check = checkSignIn(empId, row, login);
  if (!check.ok) {
    console.warn(`apparel-rexius-signin: refused employee ${empId}: ${check.reason}`);
    throw new HttpError(403, NOT_ADDED);
  }

  // A magic link for an existing login signs that login in; nothing is emailed by generateLink.
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: check.email });
  const props = link?.properties;
  if (linkErr || !props?.hashed_token || link?.user?.id !== row!.user_id) {
    console.error("apparel-rexius-signin: couldn't make the sign-in link", linkErr?.message ?? "no token");
    throw new HttpError(500, "Couldn't finish signing you in. Try again, or ask an admin.");
  }
  return { token_hash: props.hashed_token, type: props.verification_type || "magiclink" };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });

  try {
    if (origin && !ALLOWED_ORIGINS.has(origin)) throw new HttpError(403, "Origin not allowed.");
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(500, "Function is missing its SUPABASE_* environment variables.");

    let body: Record<string, unknown> | null = null;
    try { body = (await req.json()) as Record<string, unknown>; } catch { /* handled below */ }
    const code = cleanCode(body?.code);
    if (!code) throw new HttpError(400, REXIUS_FAILED);

    const employee = await askRexius(code);
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      db: { schema: "apparel" },
    });
    return json(await signInFor(admin, employee.empId), 200, origin);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, origin);
    console.error("apparel-rexius-signin unexpected error", (e as Error)?.message ?? e);
    return json({ error: "Unexpected error. Check the function logs." }, 500, origin);
  }
});
