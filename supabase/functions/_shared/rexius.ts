// Rexius app sign-in: the rules shared by apparel-rexius-signin and admin-users.
//
// No imports, so it runs under plain Node for the tests:
//   node supabase/functions/_shared/rexius.test.ts
//
// The Rexius app opens Apparel with a one-time code. apparel-rexius-signin sends that code from the
// server straight to the Rexius app's server, which answers with the employee it belongs to:
//   {"success":1,"message":"","employee":"{\"EmpID\":\"10091\",\"Name\":\"...\"}","token":"...","projectKey":"..."}
// `employee` is JSON inside a string. The token and projectKey are for the Rexius app's own design and
// are never used, kept or logged here. Because the answer comes server to server, the employee number in
// it can be trusted; the same number sent by a browser could not be.
//
// Each person has one login in the Supabase project, shared by Apparel and the Recruiter. The login
// carries the employee number in app_metadata.rexius_emp_id, which only the service role can write. An
// admin adding someone in Admin, Users is what puts it there; nothing here ever creates a person.

/** The Rexius app's sign-in service. */
export const REXIUS_AUTH_URL = "https://app.rexius.com/API/authAPI.php";

/** The key on a login's app_metadata that holds its employee number. The Recruiter uses the same one. */
export const EMP_KEY = "rexius_emp_id";

/** An employee number as we store it: digits only, 1 to 12 of them, kept exactly as given apart from spaces at the ends. */
export function cleanEmployeeId(v: unknown): string | null {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) v = String(v);
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^[0-9]{1,12}$/.test(s) ? s : null;
}

/** A one-time code from the page: a short string of printable characters, or null. */
export function cleanCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= 1024 && /^[\x21-\x7e]+$/.test(s) ? s : null;
}

/** The employee in the Rexius app's answer, or null when the sign-in didn't work. */
export function parseRexiusReply(j: unknown): { empId: string; name: string } | null {
  if (!j || typeof j !== "object") return null;
  const r = j as Record<string, unknown>;
  if (Number(r.success) !== 1) return null;
  let emp: unknown = r.employee;
  if (typeof emp === "string") {
    try { emp = JSON.parse(emp); } catch { return null; }
  }
  if (!emp || typeof emp !== "object") return null;
  const e = emp as Record<string, unknown>;
  const empId = cleanEmployeeId(e.EmpID);
  if (!empId) return null;
  const name = typeof e.Name === "string" ? e.Name.trim().slice(0, 120) : "";
  return { empId, name };
}

/** The Apparel user found by employee number, as the sign-in function reads it. */
export type AppUserRow = { user_id: string; active: boolean };
/** That user's login. */
export type Login = { id: string; email?: string | null; app_metadata?: Record<string, unknown> | null };

/**
 * Whether the employee may sign in to Apparel as this login. Every refusal gets the same message on the
 * page; `reason` is for the function's log only.
 */
export function checkSignIn(empId: string, row: AppUserRow | null, login: Login | null):
  { ok: true; email: string } | { ok: false; reason: string } {
  if (!row) return { ok: false, reason: "no Apparel user has this employee number" };
  if (!row.active) return { ok: false, reason: "the Apparel user with this employee number is inactive" };
  if (!login || login.id !== row.user_id) return { ok: false, reason: "the Apparel user's login wasn't found" };
  const stamped = cleanEmployeeId(login.app_metadata?.[EMP_KEY]);
  if (stamped !== empId) {
    return { ok: false, reason: stamped ? "the login carries a different employee number" : "the login carries no employee number (set it again in Admin, Users)" };
  }
  const email = typeof login.email === "string" ? login.email.trim() : "";
  if (!email) return { ok: false, reason: "the login has no email address" };
  return { ok: true, email };
}

/** A login found while adding someone: its id, email and the employee number it carries, if any. */
export type Found = { id: string; email: string | null; empId: string | null };

/**
 * Which login a new Apparel user gets, from the employee number and work email the admin typed.
 *   1. The login already carrying that employee number.
 *   2. Otherwise the login with that email, if it carries no employee number.
 *   3. Otherwise a new login.
 * Refused, so an admin sorts it out by hand: two logins carrying the number; the number's login and the
 * email's login being different logins; the email's login carrying another number. A number never moves
 * from one login to another.
 */
export function chooseLogin(empId: string, email: string, byEmp: Found[], byEmail: Found | null):
  { action: "reuse"; id: string; stamp: boolean } | { action: "create" } | { error: string } {
  if (byEmp.length > 1) {
    return { error: `More than one login in the Supabase project carries employee number ${empId}. Sort it out in Supabase (Authentication, Users) before adding them here.` };
  }
  const mine = byEmp[0] ?? null;
  if (mine) {
    if (byEmail && byEmail.id !== mine.id) {
      return { error: `Employee number ${empId} is already on the login for ${mine.email || "another address"}, but ${email} is a different login. Use ${mine.email || "that login's email"}, or sort it out in Supabase first.` };
    }
    if (!byEmail && mine.email && mine.email.toLowerCase() !== email.toLowerCase()) {
      return { error: `Employee number ${empId} is already on the login for ${mine.email}. Use that email.` };
    }
    return { action: "reuse", id: mine.id, stamp: false };
  }
  if (byEmail) {
    if (byEmail.empId && byEmail.empId !== empId) {
      return { error: `${email} belongs to employee number ${byEmail.empId}, not ${empId}. Check the number.` };
    }
    return { action: "reuse", id: byEmail.id, stamp: !byEmail.empId };
  }
  return { action: "create" };
}
