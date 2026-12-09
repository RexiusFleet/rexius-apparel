// Rexius Apparel — admin-users Edge Function
//
// Lets an ACTIVE ADMIN (role = 'admin' in apparel.app_users) manage
// the apparel app's users from the browser without ever exposing the
// service-role key to the page.
//
// Request:  POST /functions/v1/admin-users
//           Authorization: Bearer <caller's Supabase access token>
//           apikey: <anon key>
//           body: { "action": "...", ...fields }
//
// Actions:
//   list                                   -> { users: [...] }
//   create  { email, employee_id, role, display_name?, department_id? }   (no password: they sign in from the Rexius app)
//   set_employee_id { user_id, employee_id }     (allowed on yourself)
//   set_role        { user_id, role }
//   set_display_name{ user_id, display_name }
//   set_department  { user_id, department_id }   (null clears it; allowed on yourself)
//   reset_password  { user_id, password }        (only logins this function made)
//   deactivate      { user_id }
//   reactivate      { user_id }
//
// A user's department is filled in on every item they check out.
//
// Employee numbers (2026-12-09): people sign in from the Rexius app, which knows them by employee number
// (apparel-rexius-signin). Adding someone finds or makes their login in the shared Supabase project and
// writes the number on it (app_metadata.rexius_emp_id) and on their app_users row. The rules for which login,
// and when to refuse, are in ../_shared/rexius.ts (chooseLogin) and are the same as the Recruiter's: one
// login per employee across both apps, and a number never moves from one login to another. A login another
// app made is never changed here, except to write the employee number on it; only logins this function made
// (app_users.login_made_by_apparel) can have their password reset.
//
// Every response is JSON. Errors look like { "error": "message" } with a
// 4xx/5xx status. Nothing is hardcoded: SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are injected by Supabase at deploy time.
//
// Deployed with gateway JWT verification OFF (supabase/config.toml) so the
// browser's CORS preflight gets through; the function verifies the JWT
// itself below, then checks the caller is an active admin.

import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2.45.4";
import { chooseLogin, cleanEmployeeId, EMP_KEY, type Found } from "../_shared/rexius.ts";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// The GitHub Pages origin the app is served from. Extra origins (for local
// testing) can be added as a comma-separated list in the optional
// APPAREL_EXTRA_ORIGINS secret, e.g. "http://localhost:5500,http://127.0.0.1:5500".
const ALLOWED_ORIGINS = new Set<string>([
  "https://rexiusfleet.github.io",
  ...(Deno.env.get("APPAREL_EXTRA_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
]);

const ROLES = ["checkout", "admin"] as const;
type Role = (typeof ROLES)[number];
const MIN_PASSWORD_LENGTH = 8;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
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
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
  });
}

function str(v: unknown, field: string, { required = true, max = 200 } = {}): string {
  if (v === undefined || v === null || v === "") {
    if (required) throw new HttpError(400, `${field} is required.`);
    return "";
  }
  if (typeof v !== "string") throw new HttpError(400, `${field} must be a string.`);
  const s = v.trim();
  if (s.length > max) throw new HttpError(400, `${field} is too long.`);
  return s;
}

function parseEmail(v: unknown): string {
  const email = str(v, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "That doesn't look like a valid email address.");
  return email;
}

function parseRole(v: unknown): Role {
  const role = str(v, "role");
  if (!(ROLES as readonly string[]).includes(role)) throw new HttpError(400, `role must be one of: ${ROLES.join(", ")}.`);
  return role as Role;
}

function parsePassword(v: unknown): string {
  if (typeof v !== "string" || !v) throw new HttpError(400, "password is required.");
  if (v.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (v.length > 72) throw new HttpError(400, "Password is too long (max 72 characters).");
  return v;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseUserId(v: unknown): string {
  const id = str(v, "user_id");
  if (!UUID_RE.test(id)) throw new HttpError(400, "user_id must be a UUID.");
  return id;
}

function parseEmployeeId(v: unknown): string {
  const id = cleanEmployeeId(v);
  if (!id) throw new HttpError(400, "Employee number must be digits only (up to 12).");
  return id;
}

/** A department id, or null for none. */
function parseDepartmentId(v: unknown): string | null {
  const id = str(v, "department_id", { required: false });
  if (!id) return null;
  if (!UUID_RE.test(id)) throw new HttpError(400, "department_id must be a UUID.");
  return id;
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
// The service-role client talks to the "apparel" schema (tables live there, not in public).
const adminOpts = { ...noSession, db: { schema: "apparel" } };

/** Verifies the caller's access token with the anon client and returns the auth user. */
async function requireCaller(req: Request): Promise<User> {
  const auth = req.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) throw new HttpError(401, "Missing Authorization: Bearer <access token> header.");
  const token = m[1].trim();

  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, noSession);
  const { data, error } = await anon.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "Your session is invalid or has expired. Sign in again.");
  return data.user;
}

type AppUserRow = { user_id: string; display_name: string | null; role: Role; active: boolean; employee_id: string | null; login_made_by_apparel: boolean };

/** Confirms, with the service-role client (bypasses RLS), that the caller is an active admin. */
async function requireActiveAdmin(admin: SupabaseClient, user: User): Promise<AppUserRow> {
  const { data, error } = await admin
    .from("app_users")
    .select("user_id, display_name, role, active")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new HttpError(500, `Couldn't read apparel.app_users: ${error.message}`);
  if (!data || !data.active || data.role !== "admin") {
    throw new HttpError(403, "Only active apparel admins can manage users.");
  }
  return data as AppUserRow;
}

async function getAppUser(admin: SupabaseClient, userId: string): Promise<AppUserRow> {
  const { data, error } = await admin
    .from("app_users")
    .select("user_id, display_name, role, active, employee_id, login_made_by_apparel")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new HttpError(500, `Couldn't read apparel.app_users: ${error.message}`);
  if (!data) throw new HttpError(404, "That person isn't an apparel app user.");
  return data as AppUserRow;
}

/** Checks the department exists, so a bad id gets a clear message rather than a foreign-key error. */
async function requireDepartment(admin: SupabaseClient, departmentId: string | null) {
  if (!departmentId) return;
  const { data, error } = await admin.from("departments").select("id").eq("id", departmentId).maybeSingle();
  if (error) throw new HttpError(500, `Couldn't read apparel.departments: ${error.message}`);
  if (!data) throw new HttpError(400, "That department doesn't exist.");
}

function forbidSelf(caller: User, targetId: string, what: string) {
  if (caller.id === targetId) throw new HttpError(400, `You can't ${what} your own account. Ask another admin.`);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

type Ctx = { admin: SupabaseClient; caller: User; body: Record<string, unknown> };

async function actList({ admin }: Ctx) {
  const { data, error } = await admin.rpc("admin_list_users");
  if (error) {
    throw new HttpError(500, `Couldn't list users: ${error.message}. Has the move_to_apparel_schema migration been run?`);
  }
  return { users: data ?? [] };
}

/** A login as chooseLogin needs it. */
async function found(admin: SupabaseClient, id: string): Promise<Found> {
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data?.user) throw new HttpError(500, `Couldn't read a login: ${error?.message ?? "not found"}`);
  return { id, email: data.user.email ?? null, empId: cleanEmployeeId(data.user.app_metadata?.[EMP_KEY]) };
}

/** The logins carrying this employee number. */
async function loginsByEmployee(admin: SupabaseClient, employeeId: string): Promise<Found[]> {
  const { data, error } = await admin.rpc("auth_user_ids_by_employee", { p_employee_id: employeeId });
  if (error) throw new HttpError(500, `Couldn't look up employee numbers: ${error.message}. Has the rexius_signin migration been run?`);
  const ids = ((data ?? []) as unknown[]).map((r) => (typeof r === "string" ? r : (r as Record<string, string>).auth_user_ids_by_employee));
  return Promise.all(ids.map((id) => found(admin, id)));
}

/** Refuses when another Apparel user already has this employee number. */
async function requireNumberFree(admin: SupabaseClient, employeeId: string, userId: string) {
  const { data, error } = await admin.from("app_users").select("user_id, display_name").eq("employee_id", employeeId).neq("user_id", userId).limit(1);
  if (error) throw new HttpError(500, `Couldn't read apparel.app_users: ${error.message}`);
  if (data?.length) throw new HttpError(409, `Employee number ${employeeId} already belongs to ${data[0].display_name || "another Apparel user"}.`);
}

/** Writes the employee number on a login, keeping everything else in its app_metadata. */
async function stampLogin(admin: SupabaseClient, userId: string, employeeId: string) {
  const { error } = await admin.auth.admin.updateUserById(userId, { app_metadata: { [EMP_KEY]: employeeId } });
  if (error) throw new HttpError(error.status ?? 500, `Couldn't write the employee number on the login: ${error.message}`);
}

async function actCreate({ admin, body }: Ctx) {
  const email = parseEmail(body.email);
  const employee_id = parseEmployeeId(body.employee_id);
  const role = parseRole(body.role);
  const display_name = str(body.display_name, "display_name", { required: false, max: 120 }) || email.split("@")[0];
  const department_id = parseDepartmentId(body.department_id);
  await requireDepartment(admin, department_id);

  // Which login: the one carrying the number, else the one with this email, else a new one.
  const byEmp = await loginsByEmployee(admin, employee_id);
  const { data: emailId, error: lookupErr } = await admin.rpc("auth_user_id_by_email", { p_email: email });
  if (lookupErr) throw new HttpError(500, `Couldn't check existing logins: ${lookupErr.message}`);
  const byEmail = emailId ? await found(admin, emailId as string) : null;
  const choice = chooseLogin(employee_id, email, byEmp, byEmail);
  if ("error" in choice) throw new HttpError(409, choice.error);

  let userId: string;
  let createdLogin = false;
  if (choice.action === "create") {
    // No password: they sign in from the Rexius app. The email is confirmed so a sign-in link works.
    const { data, error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { display_name },
      app_metadata: { [EMP_KEY]: employee_id },
    });
    if (error || !data?.user) {
      const already = /already|exists|registered/i.test(error?.message ?? "");
      throw new HttpError(already ? 409 : (error?.status ?? 500), already
        ? "A login with that email appeared while adding them. Try Add user again."
        : `Couldn't create the login: ${error?.message ?? "no user returned"}`);
    }
    userId = data.user.id;
    createdLogin = true;
  } else {
    userId = choice.id;
  }

  const { data: existingRow } = await admin
    .from("app_users")
    .select("user_id, active, login_made_by_apparel")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingRow?.active) throw new HttpError(409, "That person is already an active apparel user.");
  await requireNumberFree(admin, employee_id, userId);
  if (choice.action === "reuse" && choice.stamp) await stampLogin(admin, userId, employee_id);

  // The department is only written when the page sent one (or sent null to clear it),
  // so re-adding someone from an older page keeps the department they had.
  const row: Record<string, unknown> = {
    user_id: userId, display_name, role, active: true, employee_id,
    login_made_by_apparel: createdLogin || !!existingRow?.login_made_by_apparel,
  };
  if (body.department_id !== undefined) row.department_id = department_id;
  const { error: upsertErr } = await admin
    .from("app_users")
    .upsert(row, { onConflict: "user_id" });
  if (upsertErr) throw new HttpError(500, `Login is ready but couldn't add the app-user row: ${upsertErr.message}`);

  return {
    ok: true,
    user_id: userId,
    email,
    employee_id,
    role,
    display_name,
    department_id,
    created_login: createdLogin,
    message: createdLogin
      ? "Added. They sign in by opening Apparel from the Rexius app."
      : "Added, using the login they already had (from the Recruiter, say). They sign in by opening Apparel from the Rexius app.",
  };
}

// Allowed on yourself, so an admin can add their own number. Writes the number on their login too, which
// is what lets them in from the Rexius app. A login that already carries another number is refused.
async function actSetEmployeeId({ admin, body }: Ctx) {
  const userId = parseUserId(body.user_id);
  const employee_id = parseEmployeeId(body.employee_id);
  await getAppUser(admin, userId);
  const mine = await found(admin, userId);
  if (mine.empId && mine.empId !== employee_id) {
    throw new HttpError(409, `This person's login already carries employee number ${mine.empId}. A number can't be moved from here; change it in Supabase (Authentication, Users) if it is wrong.`);
  }
  const others = (await loginsByEmployee(admin, employee_id)).filter((f) => f.id !== userId);
  if (others.length) throw new HttpError(409, `Employee number ${employee_id} is already on the login for ${others[0].email || "someone else"}.`);
  await requireNumberFree(admin, employee_id, userId);
  if (!mine.empId) await stampLogin(admin, userId, employee_id);
  const { error } = await admin.from("app_users").update({ employee_id }).eq("user_id", userId);
  if (error) throw new HttpError(500, `Couldn't save the employee number: ${error.message}`);
  return { ok: true, user_id: userId, employee_id };
}

async function actSetRole({ admin, caller, body }: Ctx) {
  const userId = parseUserId(body.user_id);
  const role = parseRole(body.role);
  forbidSelf(caller, userId, "change the role of");
  await getAppUser(admin, userId);
  const { error } = await admin.from("app_users").update({ role }).eq("user_id", userId);
  if (error) throw new HttpError(500, `Couldn't change role: ${error.message}`);
  return { ok: true, user_id: userId, role };
}

async function actSetDisplayName({ admin, body }: Ctx) {
  const userId = parseUserId(body.user_id);
  const display_name = str(body.display_name, "display_name", { max: 120 });
  await getAppUser(admin, userId);
  const { error } = await admin.from("app_users").update({ display_name }).eq("user_id", userId);
  if (error) throw new HttpError(500, `Couldn't rename: ${error.message}`);
  return { ok: true, user_id: userId, display_name };
}

// Allowed on yourself too, like renaming: an admin sets their own department here.
async function actSetDepartment({ admin, body }: Ctx) {
  const userId = parseUserId(body.user_id);
  const department_id = parseDepartmentId(body.department_id);
  await getAppUser(admin, userId);
  await requireDepartment(admin, department_id);
  const { error } = await admin.from("app_users").update({ department_id }).eq("user_id", userId);
  if (error) throw new HttpError(500, `Couldn't change the department: ${error.message}`);
  return { ok: true, user_id: userId, department_id };
}

async function actResetPassword({ admin, body }: Ctx) {
  const userId = parseUserId(body.user_id);
  const password = parsePassword(body.password);
  const target = await getAppUser(admin, userId); // only apparel users can be touched from here
  // The project's logins are shared with the Recruiter: only a login Apparel made has its password changed here.
  if (!target.login_made_by_apparel) {
    throw new HttpError(409, "This login wasn't made by Apparel (it may be shared with the Recruiter), so its password can't be changed here.");
  }
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) throw new HttpError(error.status ?? 500, `Couldn't reset the password: ${error.message}`);
  return { ok: true, user_id: userId };
}

async function setActive({ admin, caller, body }: Ctx, active: boolean) {
  const userId = parseUserId(body.user_id);
  forbidSelf(caller, userId, active ? "reactivate" : "deactivate");
  await getAppUser(admin, userId);
  // Only the apparel "active" flag is flipped. The auth user is deliberately
  // NOT banned: this Supabase project is shared with another app and the
  // same login may still be valid there.
  const { error } = await admin.from("app_users").update({ active }).eq("user_id", userId);
  if (error) throw new HttpError(500, `Couldn't ${active ? "reactivate" : "deactivate"}: ${error.message}`);
  return { ok: true, user_id: userId, active };
}

const ACTIONS: Record<string, (ctx: Ctx) => Promise<unknown>> = {
  list: actList,
  create: actCreate,
  set_employee_id: actSetEmployeeId,
  set_role: actSetRole,
  set_display_name: actSetDisplayName,
  set_department: actSetDepartment,
  reset_password: actResetPassword,
  deactivate: (ctx) => setActive(ctx, false),
  reactivate: (ctx) => setActive(ctx, true),
};

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  try {
    if (origin && !ALLOWED_ORIGINS.has(origin)) throw new HttpError(403, "Origin not allowed.");
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
      throw new HttpError(500, "Function is missing its SUPABASE_* environment variables.");
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      throw new HttpError(400, "Body must be JSON.");
    }
    if (!body || typeof body !== "object") throw new HttpError(400, "Body must be a JSON object.");

    const action = str(body.action, "action");
    const handler = ACTIONS[action];
    if (!handler) throw new HttpError(400, `Unknown action "${action}". Expected one of: ${Object.keys(ACTIONS).join(", ")}.`);

    const caller = await requireCaller(req);
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, adminOpts);
    await requireActiveAdmin(admin, caller);

    const result = await handler({ admin, caller, body });
    return json(result, 200, origin);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, origin);
    console.error("admin-users unexpected error", e);
    return json({ error: "Unexpected error. Check the function logs." }, 500, origin);
  }
});
