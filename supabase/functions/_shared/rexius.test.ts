// Tests for the Rexius app sign-in rules (rexius.ts). Run with: node supabase/functions/_shared/rexius.test.ts
// Made-up employees and addresses only.
import assert from "node:assert/strict";
import { checkSignIn, chooseLogin, cleanCode, cleanEmployeeId, parseRexiusReply } from "./rexius.ts";

// Employee numbers: digits only, kept as given (no leading zeros dropped), spaces at the ends trimmed.
assert.equal(cleanEmployeeId("10091"), "10091");
assert.equal(cleanEmployeeId(" 00042 "), "00042");
assert.equal(cleanEmployeeId(10091), "10091");
for (const bad of ["", " ", "12a", "1 2", "-5", "1234567890123", null, undefined, 1.5, -3, {}]) assert.equal(cleanEmployeeId(bad), null, String(bad));

// One-time codes: printable, no spaces inside, not absurdly long.
assert.equal(cleanCode(" abc123-_.~ "), "abc123-_.~");
for (const bad of ["", "a b", "a\nb", "x".repeat(1025), 5, null]) assert.equal(cleanCode(bad), null, String(bad));

// The Rexius app's answer: `employee` is JSON inside a string; the token and projectKey are ignored.
const reply = { success: 1, message: "", employee: JSON.stringify({ EmpID: "10091", Name: "Pat Example" }), token: "t", projectKey: "k" };
assert.deepEqual(parseRexiusReply(reply), { empId: "10091", name: "Pat Example" });
assert.deepEqual(parseRexiusReply({ ...reply, success: "1" }), { empId: "10091", name: "Pat Example" }, "success may come as text");
assert.deepEqual(parseRexiusReply({ success: 1, employee: { EmpID: 10091 } }), { empId: "10091", name: "" }, "or as an object, with a number");
assert.equal(parseRexiusReply({ ...reply, success: 0 }), null, "a failed sign-in");
assert.equal(parseRexiusReply({ ...reply, employee: "not json" }), null);
assert.equal(parseRexiusReply({ ...reply, employee: JSON.stringify({ EmpID: "abc" }) }), null, "a number that isn't digits");
assert.equal(parseRexiusReply({ ...reply, employee: JSON.stringify({ Name: "No number" }) }), null);
assert.equal(parseRexiusReply(null), null);
assert.equal(parseRexiusReply("text"), null);

// Signing in: only an active Apparel user, whose login carries the same number and has an email.
const login = { id: "u-pat", email: "pat@example.com", app_metadata: { provider: "email", rexius_emp_id: "10091" } };
assert.deepEqual(checkSignIn("10091", { user_id: "u-pat", active: true }, login), { ok: true, email: "pat@example.com" });
const refused = (r: ReturnType<typeof checkSignIn>) => (r.ok ? "" : r.reason);
assert.match(refused(checkSignIn("10091", null, null)), /no Apparel user/, "not added: refused, nothing created");
assert.match(refused(checkSignIn("10091", { user_id: "u-pat", active: false }, login)), /inactive/);
assert.match(refused(checkSignIn("10091", { user_id: "u-pat", active: true }, null)), /wasn't found/);
assert.match(refused(checkSignIn("10091", { user_id: "u-pat", active: true }, { ...login, id: "u-other" })), /wasn't found/);
assert.match(refused(checkSignIn("10091", { user_id: "u-pat", active: true }, { ...login, app_metadata: { provider: "email" } })), /no employee number/, "a number typed straight into the table isn't enough");
assert.match(refused(checkSignIn("10091", { user_id: "u-pat", active: true }, { ...login, app_metadata: { rexius_emp_id: "555" } })), /different employee number/);
assert.match(refused(checkSignIn("10091", { user_id: "u-pat", active: true }, { ...login, email: "" })), /no email/);

// Adding someone: which login they get.
const pat = { id: "u-pat", email: "pat@example.com", empId: "10091" };
const plain = { id: "u-jo", email: "jo@example.com", empId: null };
assert.deepEqual(chooseLogin("10091", "pat@example.com", [pat], { ...pat }), { action: "reuse", id: "u-pat", stamp: false }, "the login carrying the number");
assert.deepEqual(chooseLogin("10091", "PAT@example.com", [pat], null), { action: "reuse", id: "u-pat", stamp: false }, "email case doesn't matter");
assert.deepEqual(chooseLogin("20001", "jo@example.com", [], plain), { action: "reuse", id: "u-jo", stamp: true }, "an existing login (the Recruiter's, say) gets the number");
assert.deepEqual(chooseLogin("20002", "new@example.com", [], null), { action: "create" }, "nobody yet: a new login");
const err = (r: ReturnType<typeof chooseLogin>) => ("error" in r ? r.error : "");
assert.match(err(chooseLogin("10091", "jo@example.com", [pat], plain)), /already on the login for pat@example.com/, "number and email on different logins");
assert.match(err(chooseLogin("10091", "other@example.com", [pat], null)), /Use that email/, "the number's login has another email");
assert.match(err(chooseLogin("30003", "pat@example.com", [], pat)), /belongs to employee number 10091/, "never moves a number");
assert.match(err(chooseLogin("10091", "pat@example.com", [pat, { ...plain, empId: "10091" }], null)), /More than one login/);

console.log("rexius sign-in rules: all tests passed");
