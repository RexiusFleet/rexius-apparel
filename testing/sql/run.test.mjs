// Tests for the rules that live in the database: who can do what, stock and cost, low-stock alerts,
// overflow and invoice coding reports. Everything runs in an in-memory Postgres built from the repo's own
// SQL files (see harness.mjs). Nothing here touches the live Supabase project.
//
//   cd testing/sql && npm install     (once)
//   node run.test.mjs                 (or: npm test)
import assert from "node:assert/strict";
import { buildDatabase, rerun, session } from "./harness.mjs";

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// A fresh database for each test, with two departments, an admin, two checkout users and one item at $10.00
// with a reorder point of 2.
async function setup() {
  const db = await buildDatabase();
  const s = session(db);
  const dept10 = (await s.one("insert into apparel.departments (name, code) values ('Admin', '10') returning id")).id;
  const dept20 = (await s.one("insert into apparel.departments (name, code) values ('Yard', '20') returning id")).id;
  const admin = await s.addUser("Ada", "admin", dept10);
  const pat = await s.addUser("Pat", "checkout", dept20);
  const sam = await s.addUser("Sam", "checkout", dept20);
  const gone = await s.addUser("Gone", "checkout", dept20, false);
  const item = (await s.one("insert into apparel.items (sku, name, size, unit_cost, reorder_threshold) values ('VEST-L', 'Vest', 'L', 10, 2) returning id")).id;
  const onHand = async (id = item) => (await s.one("select on_hand from apparel.inventory_all where id = $1", [id])).on_hand;
  // Stock changes entered the way the SQL Editor would (no login), so each test controls cost and date exactly.
  const tx = (type, qty, extra = {}) => {
    const row = { type, item_id: item, qty_change: qty, performed_by: admin, ...(type === "checkout" ? { department_id: dept20 } : {}), ...extra };
    const cols = Object.keys(row);
    return s.one(`insert into apparel.transactions (${cols.join(", ")}) values (${cols.map((_, i) => "$" + (i + 1)).join(", ")}) returning *`, Object.values(row));
  };
  return { db, s, dept10, dept20, admin, pat, sam, gone, item, onHand, tx };
}

/* ---------------- Who can do what ---------------- */

test("every app table has row-level security, and nothing is open to visitors who aren't signed in", async () => {
  const { s } = await setup();
  const open = await s.q("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'apparel' and c.relkind = 'r' and not c.relrowsecurity");
  assert.deepEqual(open, [], "tables without row-level security");
  const anonTables = await s.q("select table_name, privilege_type from information_schema.role_table_grants where table_schema = 'apparel' and grantee in ('anon', 'PUBLIC')");
  assert.deepEqual(anonTables, [], "tables or views a visitor can touch");
  // Trigger functions can't be called directly, so only ordinary functions matter here.
  const anonFns = await s.q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'apparel' and p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  assert.deepEqual(anonFns, [], "functions a visitor can call");
});

test("a checkout user can check out as themselves and nothing else", async () => {
  const { s, item, pat, sam, dept20, tx, onHand } = await setup();
  await tx("receive", 10);
  await s.as(pat, async () => {
    assert.equal((await s.q("select id from apparel.items")).length > 0, true, "can read items");
    await s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values ('checkout', $1, -1, $2, $3)", [item, dept20, pat]);
    assert.match(await s.fails(() => s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values ('checkout', $1, -1, $2, $3)", [item, dept20, sam])), /row-level security/, "not as someone else");
    assert.match(await s.fails(() => s.q("insert into apparel.transactions (type, item_id, qty_change, performed_by) values ('receive', $1, 5, $2)", [item, pat])), /row-level security/, "no receiving");
    assert.match(await s.fails(() => s.q("insert into apparel.transactions (type, item_id, qty_change, performed_by) values ('adjust', $1, 5, $2)", [item, pat])), /row-level security/, "no adjusting");
    assert.equal((await s.q("update apparel.items set unit_cost = 0 where id = $1 returning id", [item])).length, 0, "can't change an item");
    assert.equal((await s.q("delete from apparel.transactions returning id")).length, 0, "can't undo");
    assert.equal((await s.q("select id from apparel.invoices")).length, 0, "no vendor documents");
    assert.match(await s.fails(() => s.q("select apparel.move_overflow($1, 1)", [item])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.coding_report(gen_random_uuid())")), /Only admins/);
    assert.match(await s.fails(() => s.q("select * from apparel.admin_list_users()")), /permission denied/);
  });
  assert.equal(await onHand(), 9);
});

test("a checkout user sees their own check outs only, but the full stock count", async () => {
  const { s, item, pat, sam, dept20, tx } = await setup();
  await tx("receive", 10);
  for (const who of [pat, sam, sam]) await s.as(who, () => s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values ('checkout', $1, -1, $2, $3)", [item, dept20, who]));
  await s.as(pat, async () => {
    const mine = await s.q("select type, performed_by from apparel.transactions");
    assert.deepEqual(mine, [{ type: "checkout", performed_by: pat }]);
    assert.equal((await s.one("select on_hand from apparel.inventory where id = $1", [item])).on_hand, 7);
  });
});

test("an inactive user, and a login that isn't an app user, see nothing and can do nothing", async () => {
  const { s, item, gone, dept20, tx } = await setup();
  await tx("receive", 10);
  const stranger = (await s.one("insert into auth.users (email) values ('other-app@example.com') returning id")).id;   // a login from the other app in the shared project
  for (const who of [gone, stranger]) await s.as(who, async () => {
    for (const t of ["items", "inventory", "departments", "transactions", "invoices", "vendor_aliases", "cost_updates", "coding_reports", "coding_report_lines", "overflow_moves", "low_stock_alerts", "program_items", "program_moves", "program_give_outs", "program_stock"])
      assert.equal((await s.q(`select 1 from apparel.${t}`)).length, 0, `${t} is hidden`);
    assert.match(await s.fails(() => s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values ('checkout', $1, -1, $2, $3)", [item, dept20, who])), /row-level security/);
  });
});

test("an admin can record a check out for someone else, and who entered it can't be changed", async () => {
  const { s, item, admin, pat, dept20, tx } = await setup();
  await tx("receive", 10);
  await s.as(admin, async () => {
    const t = await s.one("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by, entered_by) values ('checkout', $1, -1, $2, $3, $3) returning id, performed_by, entered_by", [item, dept20, pat]);
    assert.equal(t.performed_by, pat); assert.equal(t.entered_by, admin, "entered_by is the login, whatever was sent");
    const u = await s.one("update apparel.transactions set entered_by = $2, notes = 'fixed' where id = $1 returning entered_by, notes", [t.id, pat]);
    assert.equal(u.entered_by, admin); assert.equal(u.notes, "fixed");
  });
});

test("a check out can't take an item below zero; the whole save is refused and names the item", async () => {
  const { s, item, admin, pat, dept10, dept20, tx, onHand } = await setup();
  await tx("receive", 3);
  const out = (rows) => s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values " +
    rows.map((_, i) => `('checkout', $${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`).join(", "), rows.flat());
  await s.as(pat, async () => {
    assert.match(await s.fails(() => out([[item, -4, dept20, pat]])), /Not enough Vest – L on hand: 3 left, 4 asked for/);
    // Two lines of the same item, on two departments, count together, and neither is recorded.
    assert.match(await s.fails(() => out([[item, -2, dept20, pat], [item, -2, dept10, pat]])), /1 left, 2 asked for/);
  });
  assert.equal(await onHand(), 3, "nothing was recorded");
  await s.as(pat, () => out([[item, -2, dept20, pat], [item, -1, dept10, pat]]));
  assert.equal(await onHand(), 0, "all of it can go");
  await s.as(admin, async () => assert.match(await s.fails(() => out([[item, -1, dept20, pat]])), /0 left, 1 asked for/, "admins too"));
  // The SQL Editor isn't checked, and an item already below zero says 0 left.
  await tx("checkout", -2);
  assert.equal(await onHand(), -2);
  await s.as(pat, async () => assert.match(await s.fails(() => out([[item, -1, dept20, pat]])), /0 left, 1 asked for/));
  await tx("adjust", 5);
  await s.as(pat, () => out([[item, -3, dept20, pat]]));
  assert.equal(await onHand(), 0, "after an adjust it works again");
});

test("an inactive user's check out is refused by row-level security, without saying how many are on hand", async () => {
  const { s, item, gone, dept20 } = await setup();
  await s.as(gone, async () => assert.match(await s.fails(() => s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values ('checkout', $1, -5, $2, $3)", [item, dept20, gone])), /row-level security/));
});

test("a check out goes only on an active department, a test one for test items and a real one for real items", async () => {
  const { s, item, admin, pat, dept10, dept20, tx, onHand } = await setup();
  await tx("receive", 10);
  const testItem = (await s.one("insert into apparel.items (sku, name, size, unit_cost, is_test) values ('TEST-X', 'Test Product', 'X', 1, true) returning id")).id;
  await tx("receive", 10, { item_id: testItem });
  const testDept = (await s.one("select id from apparel.departments where is_test and code = 'TEST'")).id;   // added by the test mode SQL
  const oldDept = (await s.one("insert into apparel.departments (name, code, active) values ('Old Yard', '21', false) returning id")).id;
  const out = (rows) => s.q("insert into apparel.transactions (type, item_id, qty_change, department_id, performed_by) values " +
    rows.map((_, i) => `('checkout', $${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`).join(", "), rows.flat());
  await s.as(pat, async () => {
    assert.match(await s.fails(() => out([[item, -1, oldDept, pat]])), /Department 21 \(Old Yard\) is inactive/);
    assert.match(await s.fails(() => out([[item, -1, testDept, pat]])), /TEST \(Test Department\) is a test department, so only test items/);
    assert.match(await s.fails(() => out([[testItem, -1, dept20, pat]])), /Test items can only be charged to a test department, not 20 \(Yard\)/);
    // One bad line refuses the whole check out.
    assert.match(await s.fails(() => out([[item, -1, dept20, pat], [item, -1, oldDept, pat]])), /inactive/);
  });
  assert.equal(await onHand(), 10, "nothing was recorded");
  await s.as(pat, () => out([[item, -1, dept20, pat], [testItem, -1, testDept, pat]]));
  assert.equal(await onHand(), 9);
  await s.as(admin, async () => assert.match(await s.fails(() => out([[item, -1, oldDept, pat]])), /inactive/, "admins too"));

  // Editing: moving onto an inactive department is refused; a check out whose department went inactive can still have its notes changed.
  const t = (await s.one("select id from apparel.transactions where type = 'checkout' and item_id = $1", [item])).id;
  await s.as(admin, async () => {
    assert.match(await s.fails(() => s.q("update apparel.transactions set department_id = $2 where id = $1", [t, oldDept])), /inactive/);
    await s.q("update apparel.transactions set department_id = $2 where id = $1", [t, dept10]);
  });
  await s.q("update apparel.departments set active = false where id = $1", [dept10]);
  await s.as(admin, () => s.q("update apparel.transactions set notes = 'for Sam', performed_by = $2, department_id = $3 where id = $1", [t, pat, dept10]));
  assert.equal((await s.one("select notes from apparel.transactions where id = $1", [t])).notes, "for Sam");

  // The SQL Editor isn't checked.
  await tx("checkout", -1, { department_id: oldDept });
  assert.equal(await onHand(), 8);
});

/* ---------------- Cost ---------------- */

test("a check out is charged at the item's cost at that moment, whatever the request sends", async () => {
  const { s, item, pat, dept20, tx } = await setup();
  await tx("receive", 10);
  const out = (extra = {}) => s.as(pat, () => {
    const row = { type: "checkout", item_id: item, qty_change: -1, department_id: dept20, performed_by: pat, ...extra }, cols = Object.keys(row);
    return s.one(`insert into apparel.transactions (${cols.join(", ")}) values (${cols.map((_, i) => "$" + (i + 1)).join(", ")}) returning unit_cost, report_id, invoice_id, created_at > now() - interval '1 minute' as recent`, Object.values(row));
  });
  let r = await out({ unit_cost: 0.01, created_at: "2020-01-01" });
  assert.equal(Number(r.unit_cost), 10); assert.equal(r.recent, true, "the date is when it was recorded");
  await s.q("update apparel.items set unit_cost = 12.34 where id = $1", [item]);
  r = await out({ unit_cost: 10 });   // a page that loaded before the cost changed
  assert.equal(Number(r.unit_cost), 12.34);
  r = await out();                    // what the page sends now: no cost at all
  assert.equal(Number(r.unit_cost), 12.34);
});

test("the SQL Editor keeps the cost and date it is given, and a missing cost is filled in", async () => {
  const { tx } = await setup();
  await tx("receive", 10);
  let r = await tx("checkout", -1, { unit_cost: 3, created_at: "2020-01-01T00:00:00Z" });
  assert.equal(Number(r.unit_cost), 3); assert.equal(new Date(r.created_at).getUTCFullYear(), 2020);
  r = await tx("checkout", -1);
  assert.equal(Number(r.unit_cost), 10);
});

test("a receive with a cost sets the item's cost; one without leaves it alone", async () => {
  const { s, item, tx } = await setup();
  const cost = async () => Number((await s.one("select unit_cost from apparel.items where id = $1", [item])).unit_cost);
  await tx("receive", 5); assert.equal(await cost(), 10);
  await tx("receive", 5, { unit_cost: 11.5 }); assert.equal(await cost(), 11.5);
});

test("a packing slip adds stock and leaves cost alone; an invoice sets cost and adds no stock", async () => {
  const { s, item, admin, onHand } = await setup();
  const doc = async (type) => (await s.one("insert into apparel.invoices (vendor, doc_type, file_path, file_name, uploaded_by) values ('Acme', $1, gen_random_uuid()::text, 'f.pdf', $2) returning id", [type, admin])).id;
  const cost = async () => Number((await s.one("select unit_cost from apparel.items where id = $1", [item])).unit_cost);
  await s.login(admin);
  const slip = await doc("packing_slip");
  assert.equal((await s.one("select apparel.receive_packing_slip($1, $2, $3) n", [slip, { vendor: "Acme Inc", order_no: "77", date: "2026-11-01" }, [{ item_id: item, qty: 6, notes: "Packing slip: Vest L" }]])).n, 1);
  assert.equal(await onHand(), 6); assert.equal(await cost(), 10);
  assert.match(await s.fails(() => s.q("select apparel.receive_packing_slip($1, $2, $3)", [slip, {}, [{ item_id: item, qty: 0 }]])), /whole quantity of 1 or more/);

  const inv = await doc("invoice");
  await s.q("select apparel.apply_invoice_costs($1, $2, $3)", [inv, { vendor: "Acme", invoice_no: "A1", date: "2026-11-02", total: "200.00", setup_fees: "25" },
    [{ item_id: item, qty: 6, invoice_price: 9, decoration: 2.5, new_cost: 11.5, description: "Vest L" }]]);
  assert.equal(await cost(), 11.5); assert.equal(await onHand(), 6, "no stock from an invoice");
  const log = await s.one("select old_cost, new_cost from apparel.cost_updates where invoice_id = $1", [inv]);
  assert.deepEqual([Number(log.old_cost), Number(log.new_cost)], [10, 11.5]);
  assert.equal(Number((await s.one("select setup_fees from apparel.invoices where id = $1", [inv])).setup_fees), 25, "set-up fees stay on the invoice, not in cost");
  assert.match(await s.fails(() => s.q("select apparel.apply_invoice_costs($1, $2, $3)", [inv, {}, [{ item_id: item, new_cost: 1 }, { item_id: item, new_cost: 2 }]])), /more than one line/);
  assert.equal(await cost(), 11.5, "a refused invoice changes nothing");
});

test("the same packing slip can't be received twice; a second slip for the same order only when asked for", async () => {
  const { s, db, item, admin, onHand, tx } = await setup();
  const doc = async (type = "packing_slip", vendor = "Acme", is_test = false) =>
    (await s.one("insert into apparel.invoices (vendor, doc_type, file_path, file_name, uploaded_by, is_test) values ($1, $2, gen_random_uuid()::text, 'f.pdf', $3, $4) returning id", [vendor, type, admin, is_test])).id;
  const receive = (id, header, qty = 2) => s.q("select apparel.receive_packing_slip($1, $2, $3)", [id, header, [{ item_id: item, qty }]]);
  const hint = async (fn) => { try { await fn(); return null; } catch (e) { await db.exec("rollback").catch(() => {}); return e.hint; } };
  await s.login(admin);

  // The same upload, read again.
  const slip = await doc();
  await receive(slip, { vendor: "Acme, Inc.", order_no: "77" });
  assert.match(await s.fails(() => receive(slip, { vendor: "Acme", order_no: "77", allow_repeat_order: true })), /already received on .* can't be received again/);
  assert.equal(await hint(() => receive(slip, { vendor: "Acme", order_no: "77" })), "already_used");
  assert.equal(await onHand(), 2);

  // The same slip photographed again: new upload, same vendor (written differently) and order number.
  const again = await doc("packing_slip", "Unknown vendor");
  assert.match(await s.fails(() => receive(again, { vendor: "ACME Co", order_no: " 77 " })), /Order 77 from Acme, Inc. was already received on .* counted twice/);
  assert.equal(await hint(() => receive(again, { vendor: "acme", order_no: "77" })), "repeat_order");
  assert.equal(await onHand(), 2, "refused, nothing added");
  assert.equal((await s.one("select processed_at from apparel.invoices where id = $1", [again])).processed_at, null, "refused, document not marked");
  // A real second box of the same order, after "Receive it again?".
  await receive(again, { vendor: "Acme", order_no: "77", allow_repeat_order: true }, 3);
  assert.equal(await onHand(), 5);

  // Another vendor, another order number, a slip with no order number, or the test side: not repeats.
  await receive(await doc(), { vendor: "Other Co", order_no: "77" });
  await receive(await doc(), { vendor: "Acme", order_no: "78" });
  await receive(await doc(), { vendor: "Acme", order_no: "" });
  await receive(await doc("packing_slip", "Acme", true), { vendor: "Acme", order_no: "77" });
  assert.equal(await onHand(), 13);

  // An invoice already applied, or a document already used on Receive one item, can't be received as a slip.
  const inv = await doc("invoice");
  await s.q("select apparel.apply_invoice_costs($1, $2, $3)", [inv, { vendor: "Acme", invoice_no: "A1" }, []]);
  assert.match(await s.fails(() => receive(inv, { vendor: "Acme" })), /already used as an invoice/);
  const manual = await doc();
  await tx("receive", 1, { invoice_id: manual });
  assert.match(await s.fails(() => receive(manual, { vendor: "Acme", order_no: "90" })), /already been received against this document/);
  assert.equal(await onHand(), 14);
});

test("the database's vendor names follow the same rules as the page and the document reader", async () => {
  const { s } = await setup();
  const { normVendor } = await import("../../supabase/functions/invoice-extract/spread.ts");
  for (const v of ["Sample Screen Printing, Inc.", "A & B Uniforms LLC", "  Acme   Co. ", "Smith Company Corp", "Hi-Vis (West) Ltd", "", "Inc"]) {
    assert.equal((await s.one("select apparel.norm_vendor($1) n", [v])).n, normVendor(v), v);
  }
});

test("the same invoice can't be saved twice, whether read and applied, filed or edited", async () => {
  const { s, db, item, admin } = await setup();   // item at $10.00
  const doc = async ({ vendor = "Unknown vendor", type = "invoice", no = null, is_test = false, setup = null } = {}) =>
    (await s.one("insert into apparel.invoices (vendor, doc_type, invoice_no, is_test, setup_fees, file_path, file_name, uploaded_by) values ($1, $2, $3, $4, $5, gen_random_uuid()::text, 'f.pdf', $6) returning id", [vendor, type, no, is_test, setup, admin])).id;
  const apply = (id, header, cost = 12) => s.q("select apparel.apply_invoice_costs($1, $2, $3)", [id, { date: "2026-11-20", total: "100", setup_fees: "25", ...header }, [{ item_id: item, qty: 1, new_cost: cost }]]);
  const hint = async (fn) => { try { await fn(); return null; } catch (e) { await db.exec("rollback").catch(() => {}); return e.hint; } };
  const cost = async () => Number((await s.one("select unit_cost from apparel.items where id = $1", [item])).unit_cost);
  const REPEAT = /Invoice #1001 from Acme, Inc\. is already saved \(applied \w+ \d+, \d{4}\)\. The same invoice can't be saved twice\. If this is a corrected invoice, delete the earlier one under Admin, Documents first/;
  await s.login(admin);

  // Read and applied once.
  const first = await doc();
  await apply(first, { vendor: "Acme, Inc.", invoice_no: "#1001" }, 11.5);
  assert.equal(await cost(), 11.5);
  // The same invoice read again: a new upload, vendor and number written differently. Refused whole.
  const again = await doc();
  assert.match(await s.fails(() => apply(again, { vendor: "ACME Co", invoice_no: " 1001 " }, 9)), REPEAT);
  assert.equal(await hint(() => apply(again, { vendor: "acme", invoice_no: "1001" })), "repeat_invoice");
  assert.equal(await cost(), 11.5, "refused, no cost set");
  assert.deepEqual(await s.one("select processed_at, setup_fees, invoice_no from apparel.invoices where id = $1", [again]), { processed_at: null, setup_fees: null, invoice_no: null }, "refused, document not marked");
  // Filed instead of read (Admin, Documents), with its set-up fees.
  assert.match(await s.fails(() => doc({ vendor: "Acme", no: "1001", setup: 25 })), REPEAT);
  // Edited to match: a new number, a new vendor, or another document type changed to invoice.
  const other = await doc({ vendor: "Acme", no: "1002" });
  assert.match(await s.fails(() => s.q("update apparel.invoices set invoice_no = '1001' where id = $1", [other])), REPEAT);
  const elsewhere = await doc({ vendor: "Other Co", no: "1001" });
  assert.match(await s.fails(() => s.q("update apparel.invoices set vendor = 'Acme Inc' where id = $1", [elsewhere])), REPEAT);
  const slip = await doc({ vendor: "Acme", type: "packing_slip", no: "1001" });
  assert.match(await s.fails(() => s.q("update apparel.invoices set doc_type = 'invoice' where id = $1", [slip])), REPEAT);
  // As a signed-in admin, with row-level security: the same.
  assert.match(await s.fails(() => s.as(admin, () => apply(again, { vendor: "Acme", invoice_no: "1001" }))), REPEAT);
  // An invoice filed and not applied yet says so.
  await doc({ vendor: "Acme", no: "INV 2002" });
  assert.match(await s.fails(() => doc({ vendor: "Acme", no: "inv-2002" })), /Invoice #INV 2002 from Acme is already saved \(filed \w+ \d+, \d{4}\)/);

  // Not repeats: another vendor or number, no number at all, the test side, packing slips and other documents.
  await apply(await doc(), { vendor: "Acme", invoice_no: "10010" });
  await apply(await doc(), { vendor: "Acme", invoice_no: "" });
  await apply(await doc(), { vendor: "Acme", invoice_no: "" });
  await apply(await doc({ is_test: true }), { vendor: "Acme", invoice_no: "1001" });
  await doc({ vendor: "Acme", type: "packing_slip", no: "1001" });
  await doc({ vendor: "Acme", type: "other", no: "1001" });
  // The first one itself: applied again, and edited, as before.
  await apply(first, { vendor: "Acme, Inc.", invoice_no: "1001" }, 11.5);
  await s.q("update apparel.invoices set notes = 'checked', invoice_date = '2026-11-21', vendor = 'Acme Inc' where id = $1", [first]);

  // A corrected invoice: delete the earlier one first (its cost goes back), then the new one saves.
  await s.q("select apparel.delete_document($1)", [first]);
  await apply(again, { vendor: "Acme", invoice_no: "1001" }, 12.25);
  assert.equal(await cost(), 12.25);

  // Two invoices that already repeated each other before this rule are left alone until their vendor or number changes.
  await db.exec("alter table apparel.invoices disable trigger invoice_no_repeat");
  const oldOne = await doc({ vendor: "Beta", no: "7" }), oldTwo = await doc({ vendor: "Beta", no: "7" });
  await db.exec("alter table apparel.invoices enable trigger invoice_no_repeat");
  await s.q("update apparel.invoices set notes = 'still here' where id = $1", [oldTwo]);
  await apply(oldOne, { vendor: "Beta", invoice_no: "7" });

  // The page asks sooner with its own copy of the number rule (invNoKey in index.html); both agree.
  const { readFileSync } = await import("node:fs");
  const line = /^const invNoKey = .*;$/m.exec(readFileSync(new URL("../../index.html", import.meta.url), "utf8"));
  assert.ok(line, "index.html has a one-line const invNoKey = ...;");
  const invNoKey = new Function(`${line[0]}\nreturn invNoKey;`)();
  for (const n of ["#1001", " 1001 ", "INV 2002", "inv-2002", "A/B.12", "Ünï 9", "", null, "  ", "##"])
    assert.equal(invNoKey(n), (await s.one("select apparel.invoice_no_key($1) k", [n])).k, JSON.stringify(n));
});

test("an older invoice read after a newer one leaves the newer cost alone", async () => {
  const { s, item, admin } = await setup();   // item starts at $10.00
  const doc = async () => (await s.one("insert into apparel.invoices (vendor, doc_type, file_path, file_name, uploaded_by) values ('Acme', 'invoice', gen_random_uuid()::text, 'f.pdf', $1) returning id", [admin])).id;
  const apply = async (id, date, cost, extra = {}) => (await s.one("select apparel.apply_invoice_costs($1, $2, $3) n", [id, { vendor: "Acme", invoice_no: String(cost), date, total: "100", setup_fees: "", ...extra }, [{ item_id: item, qty: 4, new_cost: cost }]])).n;
  const cost = async () => Number((await s.one("select unit_cost from apparel.items where id = $1", [item])).unit_cost);
  const logged = async (id) => Number((await s.one("select count(*) n from apparel.cost_updates where invoice_id = $1", [id])).n);
  await s.login(admin);

  const nov = await doc();
  assert.equal(await apply(nov, "2026-11-10", 12), 1); assert.equal(await cost(), 12);
  const oct = await doc();
  assert.equal(await apply(oct, "2026-10-05", 9, { setup_fees: "20" }), 0, "nothing changed");
  assert.equal(await cost(), 12, "November's cost stays");
  assert.equal(await logged(oct), 0, "no cost change logged for October");
  const saved = await s.one("select invoice_date, total, setup_fees, processed_at from apparel.invoices where id = $1", [oct]);
  assert.equal(Number(saved.setup_fees), 20, "the rest of the invoice is still saved"); assert.equal(Number(saved.total), 100); assert.notEqual(saved.processed_at, null);

  // Same day: the one applied last wins. A later date wins. No date: treated as newest.
  assert.equal(await apply(await doc(), "2026-11-10", 13), 1); assert.equal(await cost(), 13);
  assert.equal(await apply(await doc(), "2026-12-01", 14), 1); assert.equal(await cost(), 14);
  const undated = await doc();
  assert.equal(await apply(undated, "", 15), 1); assert.equal(await cost(), 15);
  // That undated invoice counts as the day it was applied (pinned here to Dec 5), so an earlier-dated one leaves it alone.
  await s.q("update apparel.invoices set processed_at = '2026-12-05 12:00-08' where id = $1", [undated]);
  assert.equal(await apply(await doc(), "2026-11-20", 8), 0); assert.equal(await cost(), 15);

  // Re-applying the same invoice isn't blocked by its own earlier cost; a hand-set cost never blocks an invoice.
  assert.equal(await apply(nov, "2026-11-10", 12), 0, "November is older than the newer invoices now");
  await s.q("update apparel.items set unit_cost = 99 where id = $1", [item]);
  const jan = await doc();
  assert.equal(await apply(jan, "2027-01-15", 16), 1); assert.equal(await cost(), 16);
  assert.equal(await apply(jan, "2027-01-15", 17), 1, "the same invoice again"); assert.equal(await cost(), 17);
  // A deleted invoice no longer counts.
  await s.q("delete from apparel.invoices where id = $1", [jan]);
  assert.equal(await apply(await doc(), "2026-12-15", 18), 1, "only the Dec 5 one is left, and this is newer"); assert.equal(await cost(), 18);
});

test("a vendor match's Used count goes up once per document, and starts over when it points at another item", async () => {
  const { s, item, admin, pat } = await setup();
  const other = (await s.one("insert into apparel.items (sku, name, size, unit_cost) values ('VEST-XL', 'Vest', 'XL', 10) returning id")).id;
  const row = (item_id, extra = {}) => ({ vendor: "Acme, Inc.", vendor_key: "acme", alias_key: "2400 | safety green | l", vendor_sku: "2400_L", description: "Vest L", color: "Safety Green", size: "L", design: "", item_id, ...extra });
  const save = async (rows) => (await s.one("select apparel.record_vendor_matches($1) n", [rows])).n;
  const match = () => s.one("select item_id, uses, design from apparel.vendor_aliases where vendor_key = 'acme' and alias_key = '2400 | safety green | l'");
  await s.login(admin);

  assert.equal(await save([row(item)]), 1); assert.equal((await match()).uses, 1, "new");
  assert.equal((await match()).design, null, "blank text is saved as empty");
  await save([row(item)]); await save([row(item)]); assert.equal((await match()).uses, 3, "used on two more documents");
  await save([row(item), row(item)]); assert.equal((await match()).uses, 4, "the same line twice on one document counts once");
  await save([row(other)]); assert.deepEqual(await match(), { item_id: other, uses: 1, design: null }, "corrected to another item: starts over");
  assert.equal((await s.one("select count(*) n from apparel.vendor_aliases")).n, 1, "still one match");
  assert.equal(await save([]), 0, "nothing to save");

  assert.match(await s.fails(() => save([row(item, { alias_key: "" })])), /needs a vendor, a vendor line and an item/);
  await s.as(pat, async () => assert.match(await s.fails(() => save([row(item)])), /Only admins/));
  assert.equal((await match()).uses, 1, "refused saves change nothing");
});

test("deleting a packing slip takes back the stock received against it; the preview changes nothing", async () => {
  const { s, item, admin, pat, onHand, tx } = await setup();
  const doc = async (type = "packing_slip") => (await s.one("insert into apparel.invoices (vendor, doc_type, file_path, file_name, uploaded_by) values ('Acme', $1, gen_random_uuid()::text, 'f.pdf', $2) returning id", [type, admin])).id;
  const del = async (id, preview = false) => (await s.one("select apparel.delete_document($1, $2) d", [id, preview])).d;
  await tx("receive", 10);                                   // not on any document
  await s.login(admin);
  const slip = await doc();
  await s.q("select apparel.receive_packing_slip($1, $2, $3)", [slip, { vendor: "Acme", order_no: "5" }, [{ item_id: item, qty: 6 }]]);
  await tx("receive", 2, { invoice_id: slip });              // Receive one item with the slip attached
  await tx("adjust", -1, { invoice_id: slip });              // only receives are taken back
  assert.equal(await onHand(), 17);

  const pre = await del(slip, true);
  assert.deepEqual(pre.stock, [{ item_id: item, qty: 8, on_hand: 17, on_hand_after: 9 }]);
  assert.deepEqual([pre.deleted, pre.costs_restored, pre.costs_kept, pre.report_checkouts], [false, [], [], null]);
  assert.equal(await onHand(), 17, "a preview changes nothing");
  assert.equal((await s.q("select id from apparel.invoices where id = $1", [slip])).length, 1);

  await s.as(pat, async () => assert.match(await s.fails(() => del(slip)), /Only admins/));
  assert.equal((await s.as(admin, () => del(slip))).deleted, true, "as a signed-in admin, with row-level security");
  assert.equal(await onHand(), 9, "the 8 received against it are gone, the adjust and the other receive stay");
  assert.equal((await s.q("select id from apparel.invoices where id = $1", [slip])).length, 0);
  assert.match(await s.fails(() => del(slip)), /doesn't exist/);

  // Stock that has already gone out: the preview shows it going below zero, and the delete is refused, changing nothing.
  const slip2 = await doc();
  await s.q("select apparel.receive_packing_slip($1, $2, $3)", [slip2, { vendor: "Acme", order_no: "6" }, [{ item_id: item, qty: 5 }]]);
  await tx("checkout", -12);
  assert.equal((await del(slip2, true)).stock[0].on_hand_after, -3);   // 9 + 5 - 12 = 2, less the 5
  assert.match(await s.fails(() => del(slip2)), /Vest – L would go below zero: 2 on hand, and this takes back 5/);
  assert.equal(await onHand(), 2);
  assert.equal((await s.q("select id from apparel.invoices where id = $1", [slip2])).length, 1, "the document stays");
});

test("removing a receive or an added adjustment can't take an item below zero; removing a check out always can", async () => {
  const { s, admin, item, tx, onHand } = await setup();
  const r1 = await tx("receive", 5), add = await tx("adjust", 2), out = await tx("checkout", -4);
  assert.equal(await onHand(), 3);
  const undo = (id) => s.q("delete from apparel.transactions where id = $1", [id]);
  await s.as(admin, async () => {
    assert.match(await s.fails(() => undo(r1.id)), /Vest – L would go below zero: 3 on hand, and this takes back 5\. Some of it has already gone out, so nothing was removed/);
    await undo(add.id);
  });
  assert.equal(await onHand(), 1, "the refused one changed nothing; the adjust (3 - 2) was fine");
  await s.as(admin, async () => { await undo(out.id); await undo(r1.id); });   // the check out puts 4 back first: 5, then 0
  assert.equal(await onHand(), 0);
  // Clearing an item's whole history at once leaves it at zero, so it works.
  await tx("receive", 4); await tx("checkout", -3);
  await s.as(admin, () => s.q("delete from apparel.transactions where item_id = $1", [item]));
  assert.equal(await onHand(), 0);
  // The SQL Editor isn't checked.
  const r2 = await tx("receive", 3); await tx("checkout", -3);
  await undo(r2.id);
  assert.equal(await onHand(), -3);
});

test("deleting an invoice puts back the costs it set, unless they changed since, and frees its coding report", async () => {
  const { s, item, admin, tx } = await setup();   // item at $10.00
  const mk = async (sku) => (await s.one("insert into apparel.items (sku, name, size, unit_cost) values ($1, 'Vest', $1, 10) returning id", [sku])).id;
  const second = await mk("XL"), third = await mk("2XL");
  const doc = async () => (await s.one("insert into apparel.invoices (vendor, doc_type, file_path, file_name, uploaded_by) values ('Acme', 'invoice', gen_random_uuid()::text, 'f.pdf', $1) returning id", [admin])).id;
  const apply = (id, date, lines, total = "100") => s.q("select apparel.apply_invoice_costs($1, $2, $3)", [id, { vendor: "Acme", invoice_no: date, date, total, setup_fees: "15" }, lines.map(([item_id, new_cost]) => ({ item_id, qty: 1, new_cost }))]);
  const cost = async (id) => Number((await s.one("select unit_cost from apparel.items where id = $1", [id])).unit_cost);
  const del = async (id, preview = false) => (await s.one("select apparel.delete_document($1, $2) d", [id, preview])).d;
  await tx("receive", 20);
  await s.login(null); await tx("checkout", -2, { created_at: "2026-11-01T12:00:00Z" }); await s.login(admin);

  const nov = await doc();
  await apply(nov, "2026-11-10", [[item, 12], [second, 12], [third, 12]]);
  await apply(nov, "2026-11-10", [[item, 12.5]]);                      // applied again: back to the cost before the first time
  const dec = await doc();
  await apply(dec, "2026-12-01", [[second, 14]]);                      // a newer invoice changed it since
  await s.q("update apparel.items set unit_cost = 11 where id = $1", [third]);   // changed by hand since
  const rep = (await s.one("select apparel.coding_report($1, true) r", [nov])).r;
  assert.equal(rep.lines.length, 1, "the check out is on November's report");

  const pre = await del(nov, true);
  assert.deepEqual(pre.costs_restored.map((x) => [x.item_id, Number(x.cost_now), Number(x.cost_back)]), [[item, 12.5, 10]]);
  assert.deepEqual(pre.costs_kept.map((x) => x.item_id).sort(), [second, third].sort());
  assert.deepEqual([Number(pre.setup_fees), pre.report_checkouts, pre.stock], [15, 1, []]);
  assert.equal(await cost(item), 12.5, "a preview changes nothing");

  await s.as(admin, () => del(nov));   // as a signed-in admin, with row-level security
  assert.deepEqual([await cost(item), await cost(second), await cost(third)], [10, 14, 11]);
  assert.equal(Number((await s.one("select count(*) n from apparel.cost_updates where invoice_id is null or invoice_id = $1", [nov])).n), 0, "its cost history is gone");
  assert.equal(Number((await s.one("select count(*) n from apparel.cost_updates where invoice_id = $1", [dec])).n), 1, "December's stays");
  assert.equal((await s.q("select id from apparel.coding_reports")).length, 0, "its coding report is gone");
  assert.equal((await s.q("select 1 from apparel.coding_report_lines")).length, 0, "the check out is free for the next report");
});

/* ---------------- Low-stock alerts ---------------- */

test("an alert is queued once, when stock crosses the reorder point", async () => {
  const { s, tx } = await setup();   // reorder point 2
  const alerts = () => s.q("select kind, on_hand, reorder_threshold from apparel.low_stock_alerts order by id");
  const calls = async () => Number((await s.one("select count(*) n from net.calls")).n);
  await tx("receive", 5);
  await tx("checkout", -2); assert.deepEqual(await alerts(), [], "3 left: above the reorder point");
  await tx("checkout", -1);
  assert.deepEqual(await alerts(), [{ kind: "low", on_hand: 2, reorder_threshold: 2 }]);
  assert.equal(await calls(), 1, "the email function is called once");
  await tx("checkout", -1); assert.equal((await alerts()).length, 1, "staying low doesn't alert again");
  await tx("receive", 5); await tx("checkout", -4);
  assert.equal((await alerts()).length, 2, "restocked and dropped again: a new alert");
});

test("an item with no reorder point never alerts and is never Low", async () => {
  const { s, item, admin, tx } = await setup();
  await s.q("update apparel.items set reorder_threshold = null where id = $1", [item]);
  await tx("receive", 3); await tx("checkout", -3);
  assert.equal((await s.q("select 1 from apparel.low_stock_alerts")).length, 0);
  const v = await s.as(admin, () => s.one("select on_hand, low_stock, refill from apparel.inventory where id = $1", [item]));
  assert.deepEqual(v, { on_hand: 0, low_stock: null, refill: false });
});

test("undoing a receive can alert; a stock change never fails because of the alert step", async () => {
  const { s, tx } = await setup();
  const r = await tx("receive", 5);
  await s.q("delete from apparel.transactions where id = $1", [r.id]);   // 5 -> 0
  assert.equal((await s.q("select 1 from apparel.low_stock_alerts")).length, 1);
  await s.q("drop function net.http_post(text, jsonb, integer)");          // the email call is unavailable
  await tx("receive", 5); await tx("checkout", -4);
  assert.equal((await s.q("select 1 from apparel.low_stock_alerts")).length, 2, "still recorded and still queued");
});

test("low stock right now lists Low and Refill items, with when each was last emailed", async () => {
  const { s, item, admin, tx } = await setup();   // reorder point 2
  const add = async (sku, threshold, active = true) => (await s.one("insert into apparel.items (sku, name, unit_cost, reorder_threshold, active) values ($1, $1, 5, $2, $3) returning id", [sku, threshold, active])).id;
  await add("ZZ-NONE", null); await add("ZZ-OFF", 5, false); await add("ZZ-FINE", 0);   // as needed (left out), inactive (left out), and a reorder point of 0 at 0 (Low)
  const box = await add("ZZ-BOX", 2);
  await tx("receive", 3); await tx("checkout", -1);   // 2: Low, emailed
  await s.q("update apparel.low_stock_alerts set status = 'sent', sent_at = '2026-11-30T17:00:00Z' where item_id = $1", [item]);
  await tx("receive", 10, { item_id: box });
  await s.login(admin); await s.q("select apparel.move_overflow($1, 8)", [box]); await s.login(null);   // rack 2: Refill
  const rows = await s.q("select sku, on_hand, overflow, kind, last_emailed from apparel.low_stock_items() where sku in ('VEST-L', 'ZZ-NONE', 'ZZ-OFF', 'ZZ-FINE', 'ZZ-BOX') order by sku");
  assert.deepEqual(rows.map((r) => [r.sku, r.on_hand, r.overflow, r.kind, r.last_emailed && new Date(r.last_emailed).toISOString()]), [
    ["VEST-L", 2, 0, "low", "2026-11-30T17:00:00.000Z"],
    ["ZZ-BOX", 10, 8, "refill", null],
    ["ZZ-FINE", 0, 0, "low", null],
  ]);
  await s.as(admin, async () => assert.match(await s.fails(() => s.q("select * from apparel.low_stock_items()")), /permission denied/, "only the email function reads it"));
});

test("an item still low a week after its last email gets a reminder, on weekday mornings at 7 Pacific", async () => {
  const { s, item, tx } = await setup();
  const at = async (t) => (await s.one("select apparel.queue_low_stock_reminders(false, $1) n", [t])).n;
  const mine = () => s.q("select on_hand, reminder from apparel.low_stock_alerts where item_id = $1 order by id", [item]);
  const calls = async () => Number((await s.one("select count(*) n from net.calls")).n);
  await tx("receive", 3); await tx("checkout", -1);   // Low: the first email
  await s.q("update apparel.low_stock_alerts set status = 'sent', sent_at = created_at, created_at = '2026-11-30T17:00:00Z' where item_id = $1", [item]);   // Monday Nov 30
  await at("2026-12-04T15:00:00Z"); assert.equal((await mine()).length, 1, "Friday: only 4 days on");
  assert.equal(await at("2026-12-05T15:00:00Z"), 0, "never at the weekend");
  assert.equal(await at("2026-12-07T14:00:00Z"), 0, "6 am Pacific: not yet");
  const before = await calls();
  assert.ok(await at("2026-12-07T15:00:00Z") > 0, "Monday Dec 7, 7 am Pacific");
  assert.deepEqual(await mine(), [{ on_hand: 2, reminder: false }, { on_hand: 2, reminder: true }]);
  assert.equal(await calls(), before + 1, "the email function is called");
  await at("2026-12-08T15:00:00Z"); assert.equal((await mine()).length, 2, "not again the next day");
  await s.q("update apparel.low_stock_alerts set status = 'sent' where item_id = $1", [item]);
  await at("2026-12-14T15:00:00Z"); assert.equal((await mine()).length, 3, "and again a week later");
  // A reminder whose email failed for good doesn't hold off the next one.
  await s.q("update apparel.low_stock_alerts set status = 'failed', attempts = 5 where item_id = $1 and created_at = '2026-12-14T15:00:00Z'", [item]);
  await at("2026-12-15T15:00:00Z"); assert.equal((await mine()).length, 4);
  // Restocked above the reorder point: no more reminders.
  await s.q("update apparel.low_stock_alerts set status = 'sent' where item_id = $1", [item]);
  await tx("receive", 5);
  await at("2026-12-28T15:00:00Z"); assert.equal((await mine()).length, 4);
  // Every reminder in the scheduled run is for a real item.
  assert.equal((await s.q("select 1 from apparel.low_stock_alerts where reminder and is_test")).length, 0);
});

test("test items are reminded about only when asked, to whoever made the change, and the email function sees it's a reminder", async () => {
  const { s, admin, tx } = await setup();
  const t = (await s.one("select id from apparel.items where sku = 'TEST-M'")).id;
  await s.login(admin); await tx("receive", 3, { item_id: t }); await tx("adjust", -1, { item_id: t }); await s.login(null);   // 2: Low
  await s.q("update apparel.low_stock_alerts set status = 'sent', sent_at = '2026-11-30T17:00:00Z' where item_id = $1", [t]);
  await s.q("select apparel.queue_low_stock_reminders(false, '2026-12-21T15:00:00Z')");
  assert.equal((await s.q("select 1 from apparel.low_stock_alerts where reminder and is_test")).length, 0, "the morning check leaves test items alone");
  assert.equal((await s.one("select apparel.queue_low_stock_reminders(p_test => true) n")).n, 1, "only the test item that alerted");
  const claimed = await s.q("select sku, reminder, triggered_by, last_emailed from apparel.claim_low_stock_alerts() where is_test");
  assert.deepEqual(claimed.map((c) => [c.sku, c.reminder, c.triggered_by, new Date(c.last_emailed).toISOString()]), [["TEST-M", true, admin, "2026-11-30T17:00:00.000Z"]]);
});

test("the reminder file schedules the morning check when pg_cron is on", async () => {
  const db = await buildDatabase({ upTo: "20261204120000_low_stock_reminders" });   // later files make it refuse to run again
  const s = session(db);
  await s.q("create schema cron");
  await s.q("create table cron.jobs (name text primary key, schedule text, command text)");
  await s.q("create function cron.schedule(n text, sch text, cmd text) returns bigint language sql as $$ insert into cron.jobs values (n, sch, cmd) on conflict (name) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$");
  // The real pg_cron has more than one cron.schedule (with and without a job name), which once made the file think it was off.
  await s.q("create function cron.schedule(sch text, cmd text) returns bigint language sql as $$ select 0::bigint $$");
  assert.equal(await rerun(db, "20261204120000_low_stock_reminders"), null);
  assert.equal(await rerun(db, "20261204120000_low_stock_reminders"), null);
  assert.deepEqual(await s.q("select * from cron.jobs"), [{ name: "apparel-low-stock-reminders", schedule: "0 14,15 * * *", command: "select apparel.queue_low_stock_reminders()" }]);
});

test("on order: admins only, keeps its date, and comes off when a receive ends Low", async () => {
  const { s, item, admin, pat, tx } = await setup();   // reorder point 2
  const mark = () => s.one("select on_order_at, on_order_note, on_order_by from apparel.items where id = $1", [item]);
  await s.as(pat, async () => assert.match(await s.fails(() => s.q("select apparel.set_on_order($1, true)", [[item]])), /Only admins/));
  await s.login(admin);
  assert.equal((await s.one("select apparel.set_on_order($1, true, ' due Dec 10 ') n", [[item]])).n, 1);
  const first = await mark();
  assert.equal(first.on_order_note, "due Dec 10"); assert.equal(first.on_order_by, admin);
  await s.q("update apparel.items set on_order_at = '2026-11-30T17:00:00Z' where id = $1", [item]);
  await s.q("select apparel.set_on_order($1, true, 'due Dec 12')", [[item]]);
  assert.deepEqual([new Date((await mark()).on_order_at).toISOString(), (await mark()).on_order_note], ["2026-11-30T17:00:00.000Z", "due Dec 12"], "marking again keeps the date");
  const v = await s.as(admin, () => s.one("select on_order_note from apparel.inventory where id = $1", [item]));
  assert.equal(v.on_order_note, "due Dec 12", "the page sees it");
  await s.login(null);
  await tx("receive", 2); assert.notEqual((await mark()).on_order_at, null, "2 on hand, still Low: still on order");
  await tx("adjust", 5); assert.notEqual((await mark()).on_order_at, null, "a count isn't a delivery");
  await tx("adjust", -5); await tx("receive", 1);
  assert.deepEqual(await mark(), { on_order_at: null, on_order_note: null, on_order_by: null }, "3 on hand, above the reorder point: off");
  await s.login(admin); await s.q("select apparel.set_on_order($1, true)", [[item]]); await s.q("select apparel.set_on_order($1, false)", [[item]]); await s.login(null);
  assert.equal((await mark()).on_order_at, null, "taken off by hand");
  // An item with no reorder point loses the mark on any receive.
  await s.q("update apparel.items set reorder_threshold = null, on_order_at = now() where id = $1", [item]);
  await tx("receive", 1); assert.equal((await mark()).on_order_at, null);
});

test("on order: no reminders for 3 weeks, then weekly again, and the emails can say it's on order", async () => {
  const { s, item, tx } = await setup();
  const at = async (t) => (await s.one("select apparel.queue_low_stock_reminders(false, $1) n", [t])).n;
  const reminders = async () => (await s.q("select 1 from apparel.low_stock_alerts where item_id = $1 and reminder", [item])).length;
  await tx("receive", 3); await tx("checkout", -1);   // Low
  await s.q("update apparel.low_stock_alerts set status = 'sent', sent_at = created_at, created_at = '2026-11-30T17:00:00Z' where item_id = $1", [item]);
  await s.q("update apparel.items set on_order_at = '2026-12-01T18:00:00Z', on_order_note = 'due Dec 10' where id = $1", [item]);   // Tuesday Dec 1
  await at("2026-12-07T15:00:00Z"); assert.equal(await reminders(), 0, "a week on, but on order");
  await at("2026-12-21T15:00:00Z"); assert.equal(await reminders(), 0, "Monday Dec 21: 20 days on order");
  await at("2026-12-22T15:00:00Z"); assert.equal(await reminders(), 1, "Tuesday Dec 22: 3 weeks, reminders are back");
  const l = await s.one("select on_order_note from apparel.low_stock_items() where item_id = $1", [item]);
  assert.equal(l.on_order_note, "due Dec 10");
  await s.q("update apparel.low_stock_alerts set created_at = now() where item_id = $1 and reminder", [item]);   // so the claim picks it up
  const c = await s.one("select reminder, on_order_note from apparel.claim_low_stock_alerts() where item_id = $1", [item]);
  assert.deepEqual(c, { reminder: true, on_order_note: "due Dec 10" });
});

test("a count is recorded even when it matches, changes stock only by the difference, and is admin-only", async () => {
  const { s, item, admin, pat, tx, onHand } = await setup();
  const counted = async () => (await s.one("select last_counted_at, last_counted_by from apparel.items where id = $1", [item]));
  const adjusts = async () => (await s.q("select qty_change, notes, performed_by from apparel.transactions where item_id = $1 and type = 'adjust' order by id", [item]));
  await tx("receive", 10);
  assert.equal((await counted()).last_counted_at, null, "never counted");
  await s.as(pat, async () => assert.match(await s.fails(() => s.q("select apparel.record_count($1, 10)", [item])), /Only admins/));
  await s.login(admin);
  assert.deepEqual((await s.one("select apparel.record_count($1, 10) r", [item])).r, { rack_before: 10, change: 0, on_hand: 10 });
  assert.equal((await adjusts()).length, 0, "a matching count adds no adjustment");
  assert.notEqual((await counted()).last_counted_at, null); assert.equal((await counted()).last_counted_by, admin);
  assert.deepEqual((await s.one("select apparel.record_count($1, 7, ' damaged ') r", [item])).r, { rack_before: 10, change: -3, on_hand: 7 });
  assert.deepEqual(await adjusts(), [{ qty_change: -3, notes: "damaged", performed_by: admin }]);
  // With stock in overflow, the count is the rack's and overflow stays.
  await s.q("select apparel.move_overflow($1, 5)", [item]);   // 2 on the rack, 5 in overflow
  assert.deepEqual((await s.one("select apparel.record_count($1, 4) r", [item])).r, { rack_before: 2, change: 2, on_hand: 9 });
  assert.equal(await onHand(), 9);
  assert.match(await s.fails(() => s.q("select apparel.record_count($1, -1)", [item])), /actual count/);
  const v = await s.as(admin, () => s.one("select last_counted_at is not null as counted from apparel.inventory where id = $1", [item]));
  assert.equal(v.counted, true, "the page sees it");
});

test("the record counts file fills in last counted from earlier adjustments, once", async () => {
  const db = await buildDatabase({ upTo: "20261205120000_on_order" });
  const s = session(db);
  const ada = await s.addUser("Ada", "admin");
  const [a, b] = [(await s.one("insert into apparel.items (sku, name, unit_cost, reorder_threshold) values ('A', 'A', 1, 1) returning id")).id,
    (await s.one("insert into apparel.items (sku, name, unit_cost, reorder_threshold) values ('B', 'B', 1, 1) returning id")).id];
  await s.q("insert into apparel.transactions (type, item_id, qty_change, performed_by, created_at) values ('receive', $1, 5, $2, '2026-11-01'), ('adjust', $1, -1, $2, '2026-11-10'), ('adjust', $1, 1, $2, '2026-11-20')", [a, ada]);
  assert.equal(await rerun(db, "20261206120000_record_counts"), null);
  const when = async (id) => (await s.one("select last_counted_at from apparel.items where id = $1", [id])).last_counted_at;
  assert.equal(new Date(await when(a)).toISOString(), "2026-11-20T00:00:00.000Z");
  assert.equal(await when(b), null, "never adjusted: never counted");
  await s.q("update apparel.items set last_counted_at = null where id = $1", [a]);
  assert.equal(await rerun(db, "20261206120000_record_counts"), null);
  assert.equal(await when(a), null, "running it again leaves the dates alone");
});

/* ---------------- Overflow ---------------- */

test("overflow moves change where stock is, never how much there is", async () => {
  const { s, item, admin, tx, onHand } = await setup();
  await tx("receive", 20);
  await s.login(admin);
  const view = () => s.as(admin, () => s.one("select on_hand, overflow, on_rack, refill, low_stock, overflow_location from apparel.inventory where id = $1", [item]));
  await s.q("select apparel.move_overflow($1, 12, 'Box 3')", [item]);
  assert.deepEqual(await view(), { on_hand: 20, overflow: 12, on_rack: 8, refill: false, low_stock: false, overflow_location: "Box 3" });
  assert.match(await s.fails(() => s.q("select apparel.move_overflow($1, 9)", [item])), /Only 8 on the rack/);
  assert.match(await s.fails(() => s.q("select apparel.move_overflow($1, -13)", [item])), /Only 12 in overflow/);
  await s.q("select apparel.move_overflow($1, -12)", [item]);
  assert.equal((await view()).overflow_location, null, "the box note is cleared when overflow is empty");
  assert.equal(await onHand(), 20);
});

test("the rack reaching the reorder point with overflow left is a Refill, not a Low", async () => {
  const { s, item, admin, tx } = await setup();   // reorder point 2
  await tx("receive", 20);
  await s.login(admin); await s.q("select apparel.move_overflow($1, 12)", [item]); await s.login(null);
  await tx("checkout", -6);   // rack 8 -> 2
  assert.deepEqual(await s.q("select kind, on_hand, overflow from apparel.low_stock_alerts"), [{ kind: "refill", on_hand: 14, overflow: 12 }]);
  const v = await s.as(admin, () => s.one("select refill, low_stock from apparel.inventory where id = $1", [item]));
  assert.deepEqual(v, { refill: true, low_stock: false });
});

test("when stock drops below the overflow count, overflow is cut to match", async () => {
  const { s, item, admin, tx } = await setup();
  await tx("receive", 20);
  await s.login(admin); await s.q("select apparel.move_overflow($1, 12)", [item]); await s.login(null);
  await tx("adjust", -15);   // 5 left, 12 said to be in overflow
  assert.equal(Number((await s.one("select sum(qty) n from apparel.overflow_moves where item_id = $1", [item])).n), 5);
  const v = await s.as(admin, () => s.one("select on_hand, overflow, on_rack from apparel.inventory where id = $1", [item]));
  assert.deepEqual(v, { on_hand: 5, overflow: 5, on_rack: 0 });
});

/* ---------------- Invoice coding reports ---------------- */

// An applied invoice with a total and set-up fees, and check outs of $10 pieces on given days.
async function codingSetup() {
  const c = await setup();
  const { s, admin, tx } = c;
  await tx("receive", 100);
  // Numbered A<total>, then A<total>-2, A<total>-3 for more of the same total: one vendor can't have two invoices with one number.
  const numbers = new Map();
  const invoice = async (total, setup = 0) => {
    const n = (numbers.get(total) || 0) + 1; numbers.set(total, n);
    return (await s.one("insert into apparel.invoices (vendor, doc_type, invoice_no, total, setup_fees, file_path, file_name, uploaded_by) values ('Acme', 'invoice', $4, $1, $2, gen_random_uuid()::text, 'f.pdf', $3) returning id", [total, setup, admin, n === 1 ? "A" + total : `A${total}-${n}`])).id;
  };
  // Recorded with no login, so the day given is kept. Signed in, the database would put the current time on
  // each one, and check outs made in the same millisecond here would then come out in no fixed order.
  const out = async (qty, day, dept = c.dept20) => {
    await s.login(null);
    try { return await tx("checkout", -qty, { department_id: dept, created_at: `2026-11-${String(day).padStart(2, "0")}T12:00:00Z` }); }
    finally { await s.login(admin); }
  };
  const report = async (id, save = false) => (await s.one("select apparel.coding_report($1, $2) r", [id, save])).r;
  const sums = (r) => Number(r.report.setup_fees) + Number(r.report.charges_total) + Number(r.report.gap) + Number(r.report.stock_up);
  await s.login(admin);
  return { ...c, invoice, out, report, sums };
}

test("coding report: check outs fill the invoice, and what's left is Stock Up", async () => {
  const { invoice, out, report, sums } = await codingSetup();
  await out(2, 1); await out(3, 2);                         // $20 + $30
  const r = await report(await invoice(100, 15));
  assert.equal(r.saved, false);
  assert.deepEqual([r.report.setup_fees, r.report.charges_total, r.report.stock_up, r.report.gap, r.report.carried_count].map(Number), [15, 50, 35, 0, 0]);
  assert.equal(sums(r), 100, "the lines add up to the invoice total");
  assert.deepEqual(r.lines.map((l) => [l.dept_code, l.qty, Number(l.amount), l.checked_out_by]), [["20", 2, 20, "Ada"], ["20", 3, 30, "Ada"]]);
});

// How much of each check out has been charged on reports, against its whole amount.
const charged = (s) => s.q(`select round(-t.qty_change * t.unit_cost, 2)::float8 whole, coalesce(sum(l.amount), 0)::float8 charged
  from apparel.transactions t left join apparel.coding_report_lines l on l.transaction_id = t.id
  where t.type = 'checkout' group by t.id order by t.created_at`);

test("coding report: the check out at the edge is split, and the rest of it goes first on the next invoice", async () => {
  const { s, invoice, out, report, sums } = await codingSetup();
  await out(4, 1); await out(5, 2); await out(1, 3);        // $40, $50, $10
  const first = await invoice(70, 5);                       // $65 to fill: the $40 and $25 of the $50
  let r = await report(first, true);
  assert.equal(r.saved, true);
  assert.deepEqual([r.report.charges_total, r.report.gap, r.report.stock_up, r.report.carried_count, r.report.carried_total].map(Number), [65, 0, 0, 2, 35]);
  assert.equal(sums(r), 70);
  assert.deepEqual(r.lines.map((l) => [l.qty, Number(l.amount), Number(l.full_amount)]), [[4, 40, 40], [5, 25, 50]]);
  // Saved: asking again returns the same report, and its check outs are taken.
  assert.deepEqual((await report(first)).report, r.report);
  assert.deepEqual((await report(first, true)).report, r.report, "saving again changes nothing");
  assert.equal((await s.q("select 1 from apparel.coding_reports")).length, 1);
  // The next invoice takes the other $25 of the $50 first, then the $10, and nothing twice.
  r = await report(await invoice(100), true);
  assert.deepEqual([r.report.charges_total, r.report.stock_up, r.report.carried_count].map(Number), [35, 65, 0]);
  assert.deepEqual(r.lines.map((l) => [Number(l.amount), Number(l.full_amount)]), [[25, 50], [10, 10]]);
  assert.ok((await charged(s)).every((c) => c.charged === c.whole), "every check out is charged exactly once in all");
});

test("coding report: one check out bigger than the invoice no longer holds up the others or goes to department 10", async () => {
  const { s, invoice, out, report, sums } = await codingSetup();
  await out(30, 1); await out(2, 2); await out(3, 3);       // $300, then $20 and $30
  const totals = async (amount) => { const r = await report(await invoice(amount), true); assert.equal(sums(r), amount); return r; };
  let r = await totals(100);
  assert.deepEqual([r.report.charges_total, r.report.gap, r.report.carried_count, r.report.carried_total].map(Number), [100, 0, 3, 250]);
  assert.deepEqual(r.lines.map((l) => [Number(l.amount), Number(l.full_amount)]), [[100, 300]]);
  const middle = await totals(150);                          // $150 more of the $300
  r = await totals(120);                                     // its last $50, the $20, the $30, then $20 Stock Up
  assert.deepEqual(r.lines.map((l) => Number(l.amount)), [50, 20, 30]);
  assert.deepEqual([r.report.charges_total, r.report.stock_up, r.report.carried_count].map(Number), [100, 20, 0]);
  assert.deepEqual((await charged(s)).map((c) => c.charged), [300, 20, 30]);

  // Deleting the middle report puts its $150 back, first in line for the next invoice.
  await s.q("delete from apparel.coding_reports where id = $1", [middle.report.id]);
  assert.deepEqual((await charged(s)).map((c) => c.charged), [150, 20, 30]);
  r = await report(await invoice(200));
  assert.deepEqual(r.lines.map((l) => [Number(l.amount), Number(l.full_amount)]), [[150, 300]]);
  assert.equal(Number(r.report.stock_up), 50);

  // A check out on a saved report can't be deleted (undone) until the report is.
  const first = (await s.one("select id from apparel.transactions where type = 'checkout' order by created_at limit 1")).id;
  assert.match(await s.fails(() => s.q("delete from apparel.transactions where id = $1", [first])), /foreign key/);
});

test("coding report: a $0 check out goes on the next report once", async () => {
  const { s, item, invoice, out, report } = await codingSetup();
  await s.q("update apparel.items set unit_cost = 0 where id = $1", [item]);
  await out(1, 1);
  let r = await report(await invoice(50), true);
  assert.deepEqual(r.lines.map((l) => [l.qty, Number(l.amount)]), [[1, 0]]);
  assert.equal(Number(r.report.stock_up), 50);
  r = await report(await invoice(50));
  assert.deepEqual(r.lines, [], "not again");
});

test("coding report: a preview changes nothing, and deleting a report frees its check outs", async () => {
  const { s, invoice, out, report } = await codingSetup();
  await out(2, 1);
  const inv = await invoice(50);
  await report(inv);
  assert.equal((await s.q("select 1 from apparel.coding_reports")).length, 0);
  assert.equal((await s.q("select 1 from apparel.coding_report_lines")).length, 0);
  const saved = await report(inv, true);
  assert.equal(Number((await s.one("select count(*) n from apparel.coding_report_lines where report_id = $1", [saved.report.id])).n), 1);
  await s.q("delete from apparel.coding_reports where id = $1", [saved.report.id]);
  assert.equal((await s.q("select 1 from apparel.coding_report_lines")).length, 0);
  assert.equal((await report(await invoice(50))).lines.length, 1, "the check out is waiting again");
});

test("coding report: check outs on reports saved before the split moved over whole, and the old marks were emptied", async () => {
  const { db, s, admin, invoice, out, report } = await codingSetup();
  await out(4, 1); await out(5, 2);                         // $40 on an old-style report, $50 waiting
  const inv = await invoice(70);
  // An old-style saved report: the check out marked with report_id, and the $30 gap to department 10.
  const rep = (await s.one("insert into apparel.coding_reports (invoice_id, invoice_total, charges_total, gap, carried_count, carried_total, created_by) values ($1, 70, 40, 30, 1, 50, $2) returning id", [inv, admin])).id;
  await s.q("update apparel.transactions set report_id = $1 where created_at = '2026-11-01T12:00:00Z'", [rep]);
  assert.equal(await rerun(db, "20261202210000_split_checkouts_across_coding_reports"), null);
  assert.equal(Number((await s.one("select count(*) n from apparel.transactions where report_id is not null")).n), 0);
  const old = await report(inv);
  assert.equal(old.saved, true);
  assert.deepEqual([old.report.gap, ...old.lines.map((l) => l.amount)].map(Number), [30, 40], "it reads as it did");
  assert.deepEqual((await report(await invoice(50))).lines.map((l) => Number(l.amount)), [50], "only the other one is waiting");
});

test("coding report: its invoice's total, set-up fees and type can't change while the report is saved", async () => {
  const { s, item, invoice, out, report } = await codingSetup();
  await out(2, 1);
  const inv = await invoice(100, 10);
  await report(inv, true);
  const edit = (set, params = []) => s.q(`update apparel.invoices set ${set} where id = $1`, [inv, ...params]);
  for (const set of ["total = 140", "setup_fees = 25", "setup_fees = null", "doc_type = 'packing_slip'"])
    assert.match(await s.fails(() => edit(set)), /Delete the report first/, set);
  await edit("vendor = 'Acme Two', invoice_no = 'B2', invoice_date = '2026-12-01', notes = 'fixed', total = 100.00, setup_fees = 10");
  assert.equal((await s.one("select vendor from apparel.invoices where id = $1", [inv])).vendor, "Acme Two", "the rest still edits");

  // Applying it again: the same figures go through, new ones are refused and change nothing.
  const apply = (total, setup_fees) => s.q("select apparel.apply_invoice_costs($1, $2, $3)", [inv, { vendor: "Acme Two", invoice_no: "B2", date: "2026-12-01", total, setup_fees }, [{ item_id: item, qty: 1, new_cost: 12 }]]);
  await apply("100", "10");
  assert.match(await s.fails(() => apply("120", "10")), /Delete the report first/);
  await s.q("update apparel.items set unit_cost = 10 where id = $1", [item]);
  assert.match(await s.fails(() => apply("100", "12")), /Delete the report first/);
  assert.equal(Number((await s.one("select unit_cost from apparel.items where id = $1", [item])).unit_cost), 10, "a refused apply sets no cost");

  // With the report deleted, the change goes through and the report is made again from the new figures.
  await s.q("delete from apparel.coding_reports where invoice_id = $1", [inv]);
  await edit("total = 140, setup_fees = 25");
  const r = await report(inv, true);
  assert.deepEqual([r.report.invoice_total, r.report.setup_fees, r.report.charges_total, r.report.stock_up].map(Number), [140, 25, 20, 95]);

  // An invoice with no setup fees, applied again with the box left blank.
  const plain = await invoice(30);
  await report(plain, true);
  await s.q("select apparel.apply_invoice_costs($1, $2, $3)", [plain, { vendor: "Acme", invoice_no: "A30", date: "", total: "30", setup_fees: "" }, [{ item_id: item, qty: 1, new_cost: 12 }]]);
});

test("coding report: test items' check outs never land on a real invoice", async () => {
  const { s, admin, dept20, invoice, out, report } = await codingSetup();
  const testItem = (await s.one("select id from apparel.items where is_test limit 1")).id;
  await s.login(null);
  await s.q("insert into apparel.transactions (type, item_id, qty_change, unit_cost, department_id, performed_by) values ('checkout', $1, -1, 99, $2, $3)", [testItem, dept20, admin]);
  await s.login(admin);
  await out(1, 1);
  const r = await report(await invoice(50));
  assert.deepEqual(r.lines.map((l) => Number(l.amount)), [10]);
});

/* ---------------- The SQL files themselves ---------------- */

/* ---------------- Sign-in from the Rexius app ---------------- */

test("employee numbers: digits only, one person each, and set only by the server, never from the page", async () => {
  const { s, admin, pat, sam } = await setup();
  await s.q("update apparel.app_users set employee_id = '10091', login_made_by_apparel = true where user_id = $1", [pat]);   // as admin-users (service role) or the SQL Editor
  assert.match(await s.fails(() => s.q("update apparel.app_users set employee_id = '10091' where user_id = $1", [sam])), /unique|duplicate/, "one person per number");
  for (const bad of ["", "12a", " 123", "1234567890123"])
    assert.match(await s.fails(() => s.q("update apparel.app_users set employee_id = $2 where user_id = $1", [sam, bad])), /app_users_employee_id_digits/, `"${bad}" is refused`);
  const id = (await s.one("insert into auth.users (email) values ('new@example.com') returning id")).id;
  await s.as(admin, async () => {
    assert.match(await s.fails(() => s.q("update apparel.app_users set employee_id = '555' where user_id = $1", [sam])), /Admin, Users only/, "an admin can't set one from the page");
    assert.match(await s.fails(() => s.q("update apparel.app_users set employee_id = null where user_id = $1", [pat])), /Admin, Users only/, "or clear one");
    assert.match(await s.fails(() => s.q("update apparel.app_users set login_made_by_apparel = false where user_id = $1", [pat])), /Admin, Users only/, "or say who made the login");
    assert.match(await s.fails(() => s.q("insert into apparel.app_users (user_id, display_name, role, employee_id) values ($1, 'New', 'checkout', '777')", [id])), /Admin, Users only/, "or add someone with one");
    await s.q("update apparel.app_users set display_name = 'Sammy' where user_id = $1", [sam]);   // everything else still works as before
  });
  assert.deepEqual(await s.one("select employee_id, login_made_by_apparel, display_name from apparel.app_users where user_id = $1", [pat]), { employee_id: "10091", login_made_by_apparel: true, display_name: "Pat" });
  assert.equal((await s.one("select display_name from apparel.app_users where user_id = $1", [sam])).display_name, "Sammy");
});

test("the logins carrying an employee number, and the user list, are for the server only", async () => {
  const { s, admin, pat } = await setup();
  await s.q(`update auth.users set raw_app_meta_data = '{"provider":"email","rexius_emp_id":"10091"}' where id = $1`, [pat]);
  await s.q("update apparel.app_users set employee_id = '10091' where user_id = $1", [pat]);
  assert.deepEqual((await s.q("select * from apparel.auth_user_ids_by_employee(' 10091 ')")).map((r) => r.auth_user_ids_by_employee), [pat]);
  assert.deepEqual(await s.q("select * from apparel.auth_user_ids_by_employee('999')"), []);
  const row = await s.one("select employee_id, login_employee_id, login_made_by_apparel from apparel.admin_list_users() where user_id = $1", [pat]);
  assert.deepEqual(row, { employee_id: "10091", login_employee_id: "10091", login_made_by_apparel: false });
  assert.equal((await s.one("select employee_id, login_employee_id from apparel.admin_list_users() where user_id = $1", [admin])).login_employee_id, null);
  await s.as(admin, async () => {
    assert.match(await s.fails(() => s.q("select * from apparel.auth_user_ids_by_employee('10091')")), /permission denied/);
    assert.match(await s.fails(() => s.q("select * from apparel.admin_list_users()")), /permission denied/);
  });
});

test("the newest SQL files really are safe to re-run", async () => {
  const { db, s, tx, onHand } = await setup();
  await tx("receive", 5);
  // An item taken back out of side inventory in the app stays out when these files are run again.
  const fleet = (await s.one("select id from apparel.items where side limit 1")).id;
  await s.q("update apparel.items set side = false, reorder_threshold = 4 where id = $1", [fleet]);
  for (const f of ["20261127120000_checkout_cost_from_database", "20261202120000_block_repeat_packing_slips", "20261202150000_keep_newer_invoice_costs", "20261202170000_count_vendor_match_uses", "20261202210000_split_checkouts_across_coding_reports", "20261202230000_lock_coded_invoice_figures", "20261203120000_no_checkout_below_zero", "20261203150000_checkout_department_check", "20261203170000_no_delete_below_zero", "20261206120000_record_counts", "20261207120000_refuse_repeat_invoices", "20261209120000_rexius_signin", "20261210180000_employee_apparel_no_boxes", "20261214120000_employee_apparel_paperwork", "20261214200000_employee_apparel_coding_reports", "20261214230000_employee_apparel_program_year", "20261216120000_item_photos"]) assert.equal(await rerun(db, f), null, `${f} re-runs cleanly`);
  assert.equal(await onHand(), 5);
  assert.deepEqual(await s.one("select side, reorder_threshold from apparel.items where id = $1", [fleet]), { side: false, reorder_threshold: 4 });
});

test("old SQL files run again by mistake: most stop with an error and change nothing", async () => {
  const { db, s } = await setup();
  const source = async (fn) => (await s.one("select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'apparel' and p.proname = $1", [fn])).prosrc;
  const before = await source("queue_low_stock_alerts");
  for (const f of ["20261102210000_low_stock_alerts", "20261118190000_item_colors", "20261118220000_checkout_users_own_activity", "20261123120000_overflow", "20261124120000_side_inventory", "20261204120000_low_stock_reminders", "20261205120000_on_order"])
    assert.notEqual(await rerun(db, f), null, `${f} should refuse to run again`);
  assert.equal(await source("queue_low_stock_alerts"), before, "the low-stock trigger is untouched");
});

// The exceptions, which is why those files carry a warning at the top.
test("older coding report and delete files run again put back old versions, and the split file puts the current ones back", async () => {
  const { db, s, admin, invoice, out, report } = await codingSetup();
  const splits = async () => (await s.one("select prosrc like '%coding_report_lines%' b from pg_proc where proname = 'coding_report'")).b;
  const countsLines = async () => (await s.one("select prosrc like '%coding_report_lines%' b from pg_proc where proname = 'delete_document'")).b;
  await out(2, 1);
  const inv = await invoice(50);
  assert.equal(await rerun(db, "20261110120000_invoice_coding_reports"), null, "it runs without any error");
  assert.match(await s.fails(() => report(inv)), /employees/);
  assert.equal(await rerun(db, "20261118120000_checkout_by_department"), null, "it runs without any error");
  assert.equal(await splits(), false, "and puts back whole check outs only");
  assert.equal(await rerun(db, "20261202190000_delete_document_undoes_it"), null, "it runs without any error");
  assert.equal(await countsLines(), false, "and puts back the old count");
  assert.equal(await rerun(db, "20261202210000_split_checkouts_across_coding_reports"), null);
  assert.equal(await splits(), true); assert.equal(await countsLines(), true);
  await s.login(admin);
  assert.deepEqual((await report(inv)).lines.map((l) => Number(l.amount)), [20], "coding reports work again");
});

// Another one: the first packing slip file puts back the receive function that allowed a slip twice.
test("the old packing slip file run again undoes both checks, and the two newer files put them back", async () => {
  const { db, s, item, admin } = await setup();
  const blocks = async () => (await s.one("select prosrc like '%repeat_order%' b from pg_proc where proname = 'receive_packing_slip'")).b;
  const keepsNewer = async () => (await s.one("select prosrc like '%newer invoice%' b from pg_proc where proname = 'apply_invoice_costs'")).b;
  assert.equal(await rerun(db, "20261104120000_packing_slips_and_invoice_costs"), null, "it runs without any error");
  assert.equal(await blocks(), false); assert.equal(await keepsNewer(), false);
  assert.equal(await rerun(db, "20261202120000_block_repeat_packing_slips"), null);
  assert.equal(await rerun(db, "20261202150000_keep_newer_invoice_costs"), null);
  assert.equal(await blocks(), true); assert.equal(await keepsNewer(), true);
  await s.login(admin);
  const slip = (await s.one("insert into apparel.invoices (vendor, doc_type, file_path, file_name, uploaded_by) values ('Acme', 'packing_slip', 'x', 'f.pdf', $1) returning id", [admin])).id;
  await s.q("select apparel.receive_packing_slip($1, $2, $3)", [slip, { vendor: "Acme" }, [{ item_id: item, qty: 1 }]]);
  assert.match(await s.fails(() => s.q("select apparel.receive_packing_slip($1, $2, $3)", [slip, { vendor: "Acme" }, [{ item_id: item, qty: 1 }]])), /already received/);
});

/* ---------------- Employee Apparel Program ---------------- */

// Made-up styles: a polo and a fleece. add(), setCount() and give() act as the signed-in admin.
async function programSetup() {
  const base = await setup();
  const { s, admin, dept20 } = base;
  await s.login(admin);
  let seq = 0;
  const nextId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const add = async (lines, { request, test = false } = {}) => (await s.one("select apparel.program_add_stock($1, $2, $3) r", [request || nextId(), lines, test])).r;
  const polo = (size, n, extra = {}) => ({ style_no: "zz100", name: "Sample Polo", color: "Navy", size, qty: n, ...extra });
  const stock = async () => Object.fromEntries((await s.q("select i.size, st.qty from apparel.program_stock st join apparel.program_items i on i.id = st.item_id")).map((r) => [r.size, r.qty]));
  const itemId = async (size, test = false) => (await s.one("select id from apparel.program_items where size = $1 and is_test = $2", [size, test])).id;
  const setCount = async (id, n, notes = null) => (await s.one("select apparel.program_set_count($1, $2, $3) r", [id, n, notes])).r;
  const give = async (give, lines, { request, test = false } = {}) => (await s.one("select apparel.program_give_out($1, $2, $3, $4) r",
    [request || nextId(), { recipient_name: "Jo Sample", recipient_department_id: dept20, charge_type: "employee", ...give }, lines, test])).r;
  // A packing slip or invoice as the page saves it: the row only, with a made-up file path.
  const doc = async (type, { test = false } = {}) => (await s.one("insert into apparel.program_documents (doc_type, vendor, file_path, file_name, is_test, uploaded_by) values ($1, 'Unknown vendor', $2, 'scan.pdf', $3, $4) returning id",
    [type, `program/${nextId()}/scan.pdf`, test, admin])).id;
  const receive = async (id, lines, { request, header = {}, test = false } = {}) => (await s.one("select apparel.program_receive_slip($1, $2, $3, $4, $5) r",
    [request || nextId(), id, { vendor: "Sample Embroidery Co.", order_no: "SO-1", date: "2027-03-01", ...header }, lines, test])).r;
  const invoice = async (id, lines, { request, header = {}, test = false } = {}) => (await s.one("select apparel.program_apply_invoice($1, $2, $3, $4, $5) r",
    [request || nextId(), id, { vendor: "Sample Embroidery Co.", invoice_no: "1001", date: "2027-03-05", total: "500.00", setup_fees: "30", ...header }, lines, test])).r;
  const cost = async (size) => { const r = await s.one("select unit_cost, employee_price from apparel.program_items where size = $1 and not is_test", [size]); return [r.unit_cost == null ? null : Number(r.unit_cost), r.employee_price == null ? null : Number(r.employee_price)]; };
  // A give-out of M polos charged to a department at $20 each, on a fixed March day, so the oldest-first order is exact.
  const out = async (qty, day, { dept = dept20, price = 20, test = false, ...extra } = {}) => {
    const g = (await give({ charge_type: "department", charge_department_id: dept, ...extra }, [{ item_id: await itemId("M", test), qty, unit_price: price }], { test })).give_outs[0];
    await s.q("update apparel.program_give_outs set given_at = $2 where id = $1", [g.id, `2027-03-${String(day).padStart(2, "0")}T12:00:00Z`]);
    return g.id;
  };
  // An invoice saved with a total and set-up fees, ready for its coding report.
  const billed = async (total, setup = 0, { no = `B${total}`, test = false } = {}) => {
    const id = await doc("invoice", { test });
    await invoice(id, [polo("M", 0, { new_cost: 20 })], { header: { invoice_no: no, total: total == null ? null : String(total), setup_fees: String(setup) }, test });
    return id;
  };
  const report = async (id, save = false) => (await s.one("select apparel.program_coding_report($1, $2) r", [id, save])).r;
  const figures = (r) => ({ total: Number(r.report.invoice_total), setup: Number(r.report.setup_fees), charges: Number(r.report.charges_total), stock_up: Number(r.report.stock_up), carried: [r.report.carried_count, Number(r.report.carried_total)] });
  return { ...base, add, polo, stock, itemId, setCount, give, doc, receive, invoice, cost, out, billed, report, figures };
}

test("Employee Apparel: only admins can read it, and the page can change nothing but item details", async () => {
  const { s, admin, pat, add, polo, itemId } = await programSetup();
  await add([polo("M", 3)]);
  const item = await itemId("M");
  await s.as(pat, async () => {
    for (const t of ["program_items", "program_moves", "program_give_outs", "program_stock", "program_documents", "program_cost_updates", "program_coding_reports", "program_coding_report_lines"])
      assert.equal((await s.q(`select 1 from apparel.${t}`)).length, 0, `${t} is hidden from checkout users`);
    assert.match(await s.fails(() => s.q("select apparel.program_add_stock(gen_random_uuid(), $1)", [[polo("L", 1)]])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_set_count($1, 9)", [item])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_give_out(gen_random_uuid(), $1, $2)", [{}, []])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_undo_give_out(gen_random_uuid())")), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_clear_test()")), /Only admins/);
    assert.equal((await s.q("update apparel.program_items set name = 'x' where id = $1 returning id", [item])).length, 0);
  });
  await s.as(admin, async () => {
    assert.equal((await s.q("select 1 from apparel.program_stock")).length, 1, "admins see the stock");
    assert.equal((await s.q("update apparel.program_items set employee_price = 25, unit_cost = 23.4 where id = $1 returning id", [item])).length, 1, "prices can be edited");
    assert.match(await s.fails(() => s.q("update apparel.program_items set is_test = true where id = $1", [item])), /permission denied/, "never the test flag");
    assert.match(await s.fails(() => s.q("insert into apparel.program_items (style_no, name) values ('A', 'B')")), /permission denied/);
    assert.match(await s.fails(() => s.q("insert into apparel.program_moves (item_id, qty_change, kind) values ($1, 50, 'count')", [item])), /permission denied/, "stock only changes through the functions");
    assert.match(await s.fails(() => s.q("delete from apparel.program_moves")), /permission denied/);
    assert.match(await s.fails(() => s.q("delete from apparel.program_give_outs")), /permission denied/);
    assert.match(await s.fails(() => s.q("update apparel.program_give_outs set unit_price = 0")), /permission denied/);
  });
});

test("Employee Apparel: counting adds to each item, makes new items, and the same save sent twice is added once", async () => {
  const { s, admin, add, polo, stock } = await programSetup();
  const request = "22222222-2222-4222-8222-222222222222";
  const lines = [polo("M", 3), polo("L", 2), { style_no: "ZZ200", name: "Sample Fleece", size: "XL", qty: 0 }];
  assert.deepEqual(await add(lines, { request }), { already_saved: false, items_created: 3, pieces: 5 });
  assert.deepEqual(await stock(), { M: 3, L: 2 });
  const item = await s.one("select style_no, name, color, size, is_test, created_by, last_counted_by from apparel.program_items where size = 'M'");
  assert.deepEqual(item, { style_no: "ZZ100", name: "Sample Polo", color: "Navy", size: "M", is_test: false, created_by: admin, last_counted_by: admin }, "style numbers are stored in capitals");

  // A second tap, or a retry: nothing more is added.
  assert.deepEqual(await add(lines, { request }), { already_saved: true, items_created: 0, pieces: 5 });
  assert.deepEqual(await stock(), { M: 3, L: 2 });

  // The same item found again (another box) adds on. It is found by style, colour and size whatever the capitals,
  // and two lines for one item are added together.
  const more = await add([polo("m", 4, { style_no: " zz100 ", color: "navy", name: "Typed differently" }), polo("M", 1)]);
  assert.deepEqual(more, { already_saved: false, items_created: 0, pieces: 5 });
  assert.deepEqual(await stock(), { M: 8, L: 2 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_items")).n, 3);
  assert.equal((await s.one("select name from apparel.program_items where size = 'M'")).name, "Sample Polo", "an item's name isn't changed by a count");

  assert.match(await s.fails(() => add([polo("M", -1)])), /number of 0 or more/);
  assert.match(await s.fails(() => add([{ style_no: "ZZ300", size: "S", qty: 1 }])), /needs a product name/);
  assert.match(await s.fails(() => add([{ name: "No style", qty: 1 }])), /needs a style number/);
  assert.match(await s.fails(() => add([])), /nothing to save/);
  assert.match(await s.fails(() => add([polo("S", 2), { name: "No style", qty: 1 }])), /needs a style number/);
  assert.equal((await s.one("select count(*)::int n from apparel.program_items where size = 'S'")).n, 0, "a refused count leaves nothing behind");
});

test("Employee Apparel: Adjust sets an item's count, records only the difference, and saving it twice changes nothing", async () => {
  const { s, admin, add, polo, stock, itemId, setCount } = await programSetup();
  await add([polo("M", 5)]);
  const m = await itemId("M");
  assert.deepEqual(await setCount(m, 3, " two were damaged "), { before: 5, change: -2, on_hand: 3 });
  assert.deepEqual(await setCount(m, 3), { before: 3, change: 0, on_hand: 3 });
  assert.deepEqual(await s.q("select qty_change, notes, created_by from apparel.program_moves where kind = 'adjust'"), [{ qty_change: -2, notes: "two were damaged", created_by: admin }]);
  assert.deepEqual(await stock(), { M: 3 });
  assert.match(await s.fails(() => setCount(m, -1)), /actual count/);
  // An item with none left can be hidden; counting some again brings it back.
  await setCount(m, 0);
  await s.q("update apparel.program_items set active = false where id = $1", [m]);
  await setCount(m, 2);
  assert.equal((await s.one("select active from apparel.program_items where id = $1", [m])).active, true);
});

test("Employee Apparel: a give-out records who and how it's charged, at the right price, and never gives out more than there are", async () => {
  const { s, admin, dept10, dept20, add, polo, stock, itemId, give } = await programSetup();
  await add([polo("M", 5, { employee_price: 25, unit_cost: 23.4 }), polo("L", 2)]);
  const m = await itemId("M"), l = await itemId("L");

  // Employee pays the rounded employee price; a department is charged the cost.
  const emp = await give({}, [{ item_id: m, qty: 2 }]);
  assert.equal(emp.already_saved, false);
  const g = emp.give_outs[0];
  assert.deepEqual({ name: g.recipient_name, dept: g.recipient_department_id, type: g.charge_type, charge: g.charge_department_id, price: Number(g.unit_price), qty: g.qty, by: g.entered_by, test: g.is_test },
    { name: "Jo Sample", dept: dept20, type: "employee", charge: null, price: 25, qty: 2, by: admin, test: false });
  const dep = await give({ charge_type: "department", charge_department_id: dept10 }, [{ item_id: m, qty: 1 }]);
  assert.deepEqual({ charge: dep.give_outs[0].charge_department_id, price: Number(dep.give_outs[0].unit_price) }, { charge: dept10, price: 23.4 });
  // A price typed on the day wins; no charge is always 0 and needs a reason.
  assert.equal(Number((await give({}, [{ item_id: m, qty: 1, unit_price: "20" }])).give_outs[0].unit_price), 20);
  assert.match(await s.fails(() => give({ charge_type: "none" }, [{ item_id: m, qty: 1 }])), /reason for no charge/);
  const free = await give({ charge_type: "none", notes: " Replacement for a torn one " }, [{ item_id: m, qty: 1, unit_price: 99 }]);
  assert.deepEqual({ price: Number(free.give_outs[0].unit_price), notes: free.give_outs[0].notes }, { price: 0, notes: "Replacement for a torn one" });
  assert.deepEqual(await stock(), { L: 2 }, "all five M are gone");

  // Never below zero: across the whole save, and nothing of a refused save is kept.
  assert.match(await s.fails(() => give({}, [{ item_id: m, qty: 1, unit_price: 1 }])), /Only 0 of Sample Polo – Navy – M on hand/);
  assert.match(await s.fails(() => give({}, [{ item_id: l, qty: 1, unit_price: 5 }, { item_id: l, qty: 2, unit_price: 5 }])), /Only 1 of Sample Polo – Navy – L on hand \(asked for 2\)/);
  assert.deepEqual(await stock(), { L: 2 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_give_outs")).n, 4);

  // What has to be there.
  const line = [{ item_id: l, qty: 1, unit_price: 5 }];
  assert.match(await s.fails(() => give({}, [{ item_id: l, qty: 1 }])), /Enter a price for Sample Polo – Navy – L/, "no price on the item and none typed");
  assert.match(await s.fails(() => give({ recipient_name: " " }, line)), /who received it/);
  assert.match(await s.fails(() => give({ recipient_department_id: null }, line)), /recipient's department/);
  assert.match(await s.fails(() => give({ charge_type: "department" }, line)), /department to charge/);
  assert.match(await s.fails(() => give({ charge_type: "gift" }, line)), /how it is charged/);
  assert.match(await s.fails(() => give({}, [])), /at least one item/);
  assert.match(await s.fails(() => give({}, [{ item_id: l, qty: 0, unit_price: 5 }])), /how many/);
  await s.q("update apparel.departments set active = false where id = $1", [dept10]);
  assert.match(await s.fails(() => give({ charge_type: "department", charge_department_id: dept10 }, line)), /Admin is inactive/);
});

test("Employee Apparel: the same give-out sent twice is saved once, and undo puts the pieces back", async () => {
  const { s, add, polo, stock, itemId, give } = await programSetup();
  await add([polo("M", 5, { employee_price: 25 })]);
  const m = await itemId("M");
  const request = "11111111-1111-4111-8111-111111111111";
  const a = await give({}, [{ item_id: m, qty: 2 }], { request });
  const b = await give({}, [{ item_id: m, qty: 2 }], { request });
  assert.equal(b.already_saved, true);
  assert.equal(b.give_outs[0].id, a.give_outs[0].id, "the second save hands back the first");
  assert.deepEqual(await stock(), { M: 3 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_give_outs")).n, 1);

  const undone = (await s.one("select apparel.program_undo_give_out($1) r", [a.give_outs[0].id])).r;
  assert.equal(undone.qty, 2);
  assert.deepEqual(await stock(), { M: 5 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_moves where kind = 'give_out'")).n, 0);
  assert.match(await s.fails(() => s.q("select apparel.program_undo_give_out($1)", [a.give_outs[0].id])), /no longer exists/);
});

test("Employee Apparel: test and real stock are kept apart, and clearing test data leaves real data alone", async () => {
  const { s, dept20, add, polo, stock, itemId, give } = await programSetup();
  const testDept = (await s.one("select id from apparel.departments where is_test limit 1")).id;
  await add([polo("M", 5, { employee_price: 25 })]);
  await add([polo("M", 9, { employee_price: 1 })], { test: true });   // the same style on the test side is a separate item
  assert.equal((await s.one("select count(*)::int n from apparel.program_items")).n, 2);
  const real = await itemId("M"), tst = await itemId("M", true);

  assert.match(await s.fails(() => add([{ item_id: tst, qty: 1 }])), /no longer exists/, "a test item can't be counted outside test mode");
  assert.match(await s.fails(() => give({}, [{ item_id: tst, qty: 1 }])), /no longer exists/, "or given out");
  assert.match(await s.fails(() => give({}, [{ item_id: tst, qty: 1 }], { test: true })), /real department/);
  assert.match(await s.fails(() => give({ recipient_department_id: testDept }, [{ item_id: real, qty: 1 }])), /test department/);
  await give({ recipient_department_id: testDept }, [{ item_id: tst, qty: 2 }], { test: true });
  await give({}, [{ item_id: real, qty: 1 }]);

  assert.deepEqual((await s.one("select apparel.program_clear_test() r")).r, { give_outs: 1, items: 1, documents: 0, file_paths: [] });
  assert.deepEqual(await stock(), { M: 4 }, "the real item and its give-out are untouched");
  assert.deepEqual(await s.q("select is_test, recipient_department_id from apparel.program_give_outs"), [{ is_test: false, recipient_department_id: dept20 }]);
});

test("Employee Apparel: nothing it does reaches high-vis stock, reports or low-stock emails", async () => {
  const { s, item, add, polo, itemId, give, setCount, onHand, tx } = await programSetup();
  await tx("receive", 4);
  const snap = () => s.one("select (select count(*)::int from apparel.transactions) tx, (select count(*)::int from apparel.low_stock_alerts) alerts, (select count(*)::int from net.calls) calls, (select count(*)::int from apparel.items) items");
  const before = await snap();
  await add([polo("M", 3, { employee_price: 25 })]);
  await give({}, [{ item_id: await itemId("M"), qty: 2 }]);
  await setCount(await itemId("M"), 0);   // none left
  assert.deepEqual(await snap(), before);
  assert.equal(await onHand(item), 4);
});

test("Employee Apparel paperwork: only admins see it, and the page can add a document's row and nothing else", async () => {
  const { s, admin, pat, doc } = await programSetup();
  const id = await doc("packing_slip");
  const row = (uid) => ["insert into apparel.program_documents (id, doc_type, vendor, file_path, file_name, content_type, size_bytes, is_test) values (gen_random_uuid(), 'invoice', 'Unknown vendor', $1, 'a.pdf', 'application/pdf', 10, false) returning uploaded_by", [`program/${uid}/a.pdf`]];
  await s.as(pat, async () => {
    assert.match(await s.fails(() => s.q(...row("pat"))), /row-level security/);
    assert.match(await s.fails(() => s.q("select apparel.program_receive_slip(gen_random_uuid(), $1, '{}', '[]')", [id])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_apply_invoice(gen_random_uuid(), $1, '{}', '[]')", [id])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_delete_document($1)", [id])), /Only admins/);
  });
  await s.as(admin, async () => {
    assert.deepEqual(await s.q(...row("ada")), [{ uploaded_by: admin }], "an admin's upload is saved as theirs");
    assert.match(await s.fails(() => s.q("insert into apparel.program_documents (doc_type, file_path, processed_at) values ('invoice', 'program/x/b.pdf', now())")), /permission denied/, "never as already used");
    assert.match(await s.fails(() => s.q("update apparel.program_documents set total = 1 where id = $1", [id])), /permission denied/);
    assert.match(await s.fails(() => s.q("delete from apparel.program_documents where id = $1", [id])), /permission denied/);
    assert.match(await s.fails(() => s.q("insert into apparel.program_cost_updates (item_id, document_id, new_cost) values (gen_random_uuid(), $1, 1)", [id])), /permission denied/);
    assert.match(await s.fails(() => s.q("select apparel.program_item_for_line('{}', 1, false)")), /permission denied/, "the helper is the functions' own");
  });
});

test("Employee Apparel paperwork: a packing slip adds only what goes into stock, once, and is refused a second time", async () => {
  const { s, admin, add, polo, stock, doc, receive } = await programSetup();
  await add([polo("M", 2)]);
  const slip = await doc("packing_slip");
  const request = "33333333-3333-4333-8333-333333333333";
  // The slip lists 10 M, 6 L and 4 XL; 3 M and 1 L are extras, and every XL was someone's order.
  const lines = [polo("M", 3, { shipped: 10 }), polo("L", 1, { shipped: 6 }), polo("XL", 0, { shipped: 4 })];
  assert.deepEqual(await receive(slip, lines, { request }), { already_saved: false, items_created: 2, pieces: 4 });
  assert.deepEqual(await stock(), { M: 5, L: 1 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_items where size = 'XL'")).n, 1, "an item with none for stock is still made, ready for its cost");
  assert.deepEqual(await s.q("select kind, qty_change, notes, created_by from apparel.program_moves where document_id = $1 order by qty_change", [slip]),
    [{ kind: "receive", qty_change: 1, notes: "Packing slip listed 6", created_by: admin }, { kind: "receive", qty_change: 3, notes: "Packing slip listed 10", created_by: admin }]);
  const saved = await s.one("select doc_type, vendor, order_no, doc_date::text d, processed_by, processed_at is not null used from apparel.program_documents where id = $1", [slip]);
  assert.deepEqual(saved, { doc_type: "packing_slip", vendor: "Sample Embroidery Co.", order_no: "SO-1", d: "2027-03-01", processed_by: admin, used: true });

  // A second tap or a retry of the same save adds nothing; any other save of this document is refused.
  assert.deepEqual(await receive(slip, lines, { request }), { already_saved: true, items_created: 0, pieces: 4 });
  assert.match(await s.fails(() => receive(slip, lines)), /already been used/);
  assert.deepEqual(await stock(), { M: 5, L: 1 });

  // The same order photographed again is a new upload: refused unless it really is a second box.
  const again = await doc("packing_slip");
  assert.match(await s.fails(() => receive(again, [polo("M", 1)], { header: { vendor: "sample embroidery", order_no: "so-1" } })), /order so-1 from sample embroidery has already been received/);
  assert.equal((await receive(again, [polo("M", 1)], { header: { allow_repeat_order: true } })).pieces, 1);
  assert.deepEqual(await stock(), { M: 6, L: 1 });

  const bad = await doc("packing_slip");
  assert.match(await s.fails(() => receive(bad, [polo("M", "")], { header: { order_no: "SO-2" } })), /how many go into stock/);
  assert.match(await s.fails(() => receive(bad, [], { header: { order_no: "SO-2" } })), /nothing to save/);
  assert.match(await s.fails(() => receive(bad, [polo("S", 2), { name: "No style", qty: 1 }], { header: { order_no: "SO-2" } })), /needs a style number/);
  assert.equal((await s.one("select count(*)::int n from apparel.program_items where size = 'S'")).n, 0, "a refused slip leaves nothing behind");
  assert.equal((await s.one("select processed_at is null as unused from apparel.program_documents where id = $1", [bad])).unused, true);
});

test("Employee Apparel paperwork: an invoice sets what a department is charged, never the employee price, and adds no stock", async () => {
  const { s, add, polo, stock, doc, invoice, cost } = await programSetup();
  await add([polo("M", 2, { employee_price: 25, unit_cost: 20 })]);
  const inv = await doc("invoice");
  const request = "44444444-4444-4444-8444-444444444444";
  const lines = [polo("M", 0, { new_cost: "23.456", qty: 10 }), polo("L", 0, { new_cost: 24, qty: 6 })];
  assert.deepEqual(await invoice(inv, lines, { request }), { already_saved: false, items_created: 1, costs_set: 2, kept: [] });
  assert.deepEqual(await cost("M"), [23.46, 25], "cost set, employee price untouched");
  assert.deepEqual(await cost("L"), [24, null], "an item not counted yet is made with its cost");
  assert.deepEqual(await stock(), { M: 2 }, "no stock added");
  assert.deepEqual((await s.q("select old_cost, new_cost, qty from apparel.program_cost_updates where document_id = $1 order by new_cost", [inv])).map((r) => [r.old_cost == null ? null : Number(r.old_cost), Number(r.new_cost), r.qty]), [[20, 23.46, 10], [null, 24, 6]]);
  const saved = await s.one("select doc_type, invoice_no, doc_date::text d, total, setup_fees, processed_at is not null used from apparel.program_documents where id = $1", [inv]);
  assert.deepEqual({ ...saved, total: Number(saved.total), setup_fees: Number(saved.setup_fees) }, { doc_type: "invoice", invoice_no: "1001", d: "2027-03-05", total: 500, setup_fees: 30, used: true });
  assert.deepEqual(await invoice(inv, lines, { request }), { already_saved: true, items_created: 0, kept: [], costs_set: 2 });
  assert.match(await s.fails(() => invoice(inv, lines)), /already been used/);

  // The same invoice uploaded again is refused, however its number is written.
  const again = await doc("invoice");
  assert.match(await s.fails(() => invoice(again, lines, { header: { vendor: "Sample Embroidery", invoice_no: "#1001" } })), /Invoice #1001 from Sample Embroidery is already saved/);

  // An older invoice read late leaves the newer invoice's cost alone and says so; one with no date always sets it.
  const kept = await invoice(again, [polo("M", 0, { new_cost: 19 }), polo("S", 0, { new_cost: 18 })], { header: { invoice_no: "0900", date: "2026-03-05" } });
  assert.deepEqual({ items_created: kept.items_created, costs_set: kept.costs_set, kept: kept.kept.map((k) => [Number(k.cost), k.newer_date]) }, { items_created: 1, costs_set: 1, kept: [[23.46, "2027-03-05"]] });
  assert.deepEqual(await cost("M"), [23.46, 25]);
  const undated = await doc("invoice");
  await invoice(undated, [polo("M", 0, { new_cost: 21 })], { header: { invoice_no: "0800", date: "" } });
  assert.deepEqual(await cost("M"), [21, 25]);

  const bad = await doc("invoice");
  assert.match(await s.fails(() => invoice(bad, [polo("M", 0, { new_cost: "" })], { header: { invoice_no: "2000" } })), /needs a cost/);
  assert.match(await s.fails(() => invoice(bad, [polo("M", 0, { new_cost: 5 }), polo("m", 0, { new_cost: 6 })], { header: { invoice_no: "2000" } })), /already on another line/);
});

test("Employee Apparel paperwork: deleting a document takes back what it did, but never takes stock below zero", async () => {
  const { s, add, polo, stock, itemId, give, doc, receive, invoice, cost } = await programSetup();
  await add([polo("M", 1, { employee_price: 25, unit_cost: 20 })]);
  const slip = await doc("packing_slip"), inv = await doc("invoice");
  await receive(slip, [polo("M", 4), polo("L", 2)]);
  await invoice(inv, [polo("M", 0, { new_cost: 23 }), polo("L", 0, { new_cost: 24 })]);
  const del = async (id, preview = false) => (await s.one("select apparel.program_delete_document($1, $2) r", [id, preview])).r;

  // Four of the five M have gone out, so the slip's four can't all come back.
  const m = await itemId("M");
  await give({}, [{ item_id: m, qty: 4 }]);
  const look = await del(slip, true);
  assert.deepEqual({ pieces: look.pieces, short: look.short, processed: look.processed }, { pieces: 6, short: [{ item_id: m, on_hand: 1, qty: 4 }], processed: true });
  assert.match(await s.fails(() => del(slip)), /already gone out/);
  assert.deepEqual(await stock(), { M: 1, L: 2 }, "a preview and a refusal change nothing");
  await s.q("select apparel.program_undo_give_out(id) from apparel.program_give_outs");
  const gone = await del(slip);
  assert.match(gone.file_path, /^program\/.+\/scan\.pdf$/, "the page is told which file to remove");
  assert.deepEqual(await stock(), { M: 1 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_documents where id = $1", [slip])).n, 0);

  // The invoice's costs go back, except one changed by hand since.
  await s.q("update apparel.program_items set unit_cost = 30 where size = 'L'");
  const undo = await del(inv);
  assert.deepEqual({ back: undo.costs_put_back, left: undo.costs_left }, { back: 1, left: 1 });
  assert.deepEqual(await cost("M"), [20, 25]);
  assert.deepEqual(await cost("L"), [30, null]);
  assert.equal((await s.one("select count(*)::int n from apparel.program_cost_updates")).n, 0);
  assert.match(await s.fails(() => del(inv)), /no longer exists/);
  // A read that was abandoned: nothing to undo.
  const unused = await doc("invoice");
  assert.deepEqual({ ...(await del(unused)), file_path: "" }, { file_path: "", doc_type: "invoice", processed: false, pieces: 0, short: [], costs_put_back: 0, costs_left: 0 });
});

test("Employee Apparel paperwork: test and real are kept apart, clearing test data removes test paperwork, and high-vis never sees any of it", async () => {
  const { s, polo, stock, doc, receive, invoice, tx, item, onHand } = await programSetup();
  await tx("receive", 4);
  const snap = () => s.one("select (select count(*)::int from apparel.transactions) tx, (select count(*)::int from apparel.invoices) invoices, (select count(*)::int from apparel.cost_updates) costs, (select count(*)::int from apparel.low_stock_alerts) alerts, (select count(*)::int from net.calls) calls, (select count(*)::int from apparel.items) items");
  const before = await snap();
  const real = await doc("packing_slip"), realInv = await doc("invoice"), tst = await doc("packing_slip", { test: true });
  assert.match(await s.fails(() => receive(tst, [polo("M", 1)])), /no longer exists/, "a test document can't be received outside test mode");
  assert.match(await s.fails(() => receive(real, [polo("M", 1)], { test: true })), /no longer exists/);
  await receive(tst, [polo("M", 9)], { test: true });
  await receive(real, [polo("M", 2)]);   // the same order number on the test side doesn't block it
  await invoice(realInv, [polo("M", 0, { new_cost: 23 })]);
  const cleared = (await s.one("select apparel.program_clear_test() r")).r;
  assert.deepEqual({ items: cleared.items, documents: cleared.documents, files: cleared.file_paths.length }, { items: 1, documents: 1, files: 1 });
  assert.deepEqual(await stock(), { M: 2 });
  assert.equal((await s.one("select count(*)::int n from apparel.program_documents")).n, 2, "real paperwork stays");
  assert.deepEqual(await snap(), before);
  assert.equal(await onHand(item), 4);
});

test("Employee Apparel coding report: department give-outs fill the invoice after set-up fees, and the rest is Stock Up", async () => {
  const { s, admin, pat, dept10, add, polo, itemId, give, out, billed, report, figures } = await programSetup();
  await add([polo("M", 40)]);
  const a = await out(5, 1), b = await out(10, 2, { dept: dept10 });
  // Give-outs that charge no department are never on a report.
  await give({}, [{ item_id: await itemId("M"), qty: 1, unit_price: 25 }]);
  await give({ charge_type: "none", notes: "Replacement" }, [{ item_id: await itemId("M"), qty: 1 }]);
  const inv = await billed(500, 30);

  const pre = await report(inv);
  assert.equal(pre.saved, false);
  assert.deepEqual(figures(pre), { total: 500, setup: 30, charges: 300, stock_up: 170, carried: [0, 0] });
  assert.deepEqual(pre.lines.map((l) => [l.id, l.dept_code, l.recipient, l.item, l.color, l.size, l.style_no, l.qty, Number(l.unit_cost), Number(l.amount), Number(l.full_amount)]),
    [[a, "20", "Jo Sample", "Sample Polo", "Navy", "M", "ZZ100", 5, 20, 100, 100], [b, "10", "Jo Sample", "Sample Polo", "Navy", "M", "ZZ100", 10, 20, 200, 200]]);
  assert.deepEqual({ vendor: pre.invoice.vendor, no: pre.invoice.invoice_no, date: pre.invoice.invoice_date }, { vendor: "Sample Embroidery Co.", no: "B500", date: "2027-03-05" });
  assert.equal((await s.one("select count(*)::int n from apparel.program_coding_reports")).n, 0, "a preview saves nothing");

  const saved = await report(inv, true);
  assert.equal(saved.saved, true);
  assert.deepEqual(figures(saved), figures(pre));
  assert.deepEqual(await s.one("select created_by, is_test from apparel.program_coding_reports"), { created_by: admin, is_test: false });
  // Saved once: asking again returns it as saved, whatever is given out afterwards.
  await out(2, 3);
  const again = await report(inv, true);
  assert.deepEqual([again.report.id, figures(again), again.lines.length], [saved.report.id, figures(saved), 2]);
  assert.equal((await s.one("select count(*)::int n from apparel.program_coding_report_lines")).n, 2);

  // Admins only, and read-only from the page.
  await s.as(pat, async () => {
    assert.match(await s.fails(() => s.q("select apparel.program_coding_report($1)", [inv])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.program_delete_coding_report($1)", [saved.report.id])), /Only admins/);
  });
  await s.as(admin, async () => {
    assert.equal((await s.q("select 1 from apparel.program_coding_reports")).length, 1);
    assert.match(await s.fails(() => s.q("delete from apparel.program_coding_reports")), /permission denied/);
    assert.match(await s.fails(() => s.q("update apparel.program_coding_report_lines set amount = 0")), /permission denied/);
    assert.match(await s.fails(() => s.q("insert into apparel.program_coding_reports (document_id, invoice_total) values ($1, 1)", [inv])), /permission denied/);
  });
});

test("Employee Apparel coding report: the give-out at the edge is split, and the rest of it goes first on the next invoice", async () => {
  const { s, add, polo, out, billed, report, figures } = await programSetup();
  await add([polo("M", 40)]);
  const a = await out(5, 1), b = await out(10, 2), c = await out(1, 3);
  const first = await billed(250), second = await billed(100);

  const one = await report(first, true);
  assert.deepEqual(figures(one), { total: 250, setup: 0, charges: 250, stock_up: 0, carried: [2, 70] });
  assert.deepEqual(one.lines.map((l) => [l.id, Number(l.amount), Number(l.full_amount)]), [[a, 100, 100], [b, 150, 200]]);

  const two = await report(second, true);
  assert.deepEqual(two.lines.map((l) => [l.id, Number(l.amount), Number(l.full_amount)]), [[b, 50, 200], [c, 20, 20]], "the rest of the split one comes first");
  assert.deepEqual(figures(two), { total: 100, setup: 0, charges: 70, stock_up: 30, carried: [0, 0] });

  // Deleting the first report puts what it charged back in line: a new report on that invoice takes it up again.
  const gone = (await s.one("select apparel.program_delete_coding_report($1) r", [one.report.id])).r;
  assert.deepEqual(gone, { document_id: first, give_outs: 2 });
  assert.match(await s.fails(() => s.q("select apparel.program_delete_coding_report($1)", [one.report.id])), /no longer exists/);
  const redo = await report(first);
  assert.deepEqual(redo.lines.map((l) => [l.id, Number(l.amount)]), [[a, 100], [b, 150]]);
  assert.deepEqual(figures(redo), { total: 250, setup: 0, charges: 250, stock_up: 0, carried: [0, 0] }, "the other 50 of the split one is still on the second report");
});

test("Employee Apparel coding report: a give-out on a saved report can't be undone until the report is deleted, and deleting the invoice frees it", async () => {
  const { s, add, polo, stock, out, billed, report, doc, receive } = await programSetup();
  await add([polo("M", 10)]);
  const a = await out(2, 1);
  const inv = await billed(100, 10);
  const saved = await report(inv, true);

  assert.match(await s.fails(() => s.q("select apparel.program_undo_give_out($1)", [a])), /on a saved invoice coding report/);
  assert.deepEqual(await stock(), { M: 8 }, "nothing was undone");
  // Deleting the invoice deletes its report with it.
  const pre = (await s.one("select apparel.program_delete_document($1, true) r", [inv])).r;
  assert.equal(pre.processed, true);
  await s.q("select apparel.program_delete_document($1)", [inv]);
  assert.equal((await s.one("select count(*)::int n from apparel.program_coding_reports")).n + (await s.one("select count(*)::int n from apparel.program_coding_report_lines")).n, 0);
  await s.q("select apparel.program_undo_give_out($1)", [a]);
  assert.deepEqual(await stock(), { M: 10 });
  assert.equal(saved.lines.length, 1);

  // Only a saved invoice with a total gets one.
  const slip = await doc("packing_slip");
  await receive(slip, [polo("M", 1)]);
  assert.match(await s.fails(() => report(slip)), /Only a saved invoice/);
  assert.match(await s.fails(async () => report(await doc("invoice"))), /Only a saved invoice/, "an invoice uploaded but never applied");
  assert.match(await s.fails(async () => report(await billed(null, 0, { no: "NT-1" }))), /without its total/);
  assert.match(await s.fails(() => report("00000000-0000-4000-8000-00000000ffff")), /no longer exists/);
  // Set-up fees larger than the total can't push Stock Up below zero.
  const tiny = await report(await billed(20, 50, { no: "S-1" }));
  assert.deepEqual([Number(tiny.report.setup_fees), Number(tiny.report.charges_total), Number(tiny.report.stock_up)], [20, 0, 0]);
});

test("Employee Apparel coding report: test and real give-outs never share a report, clearing test data clears test reports, and high-vis reports never see any of it", async () => {
  const { s, add, polo, stock, out, billed, report, figures, tx } = await programSetup();
  const testDept = (await s.one("select id from apparel.departments where is_test limit 1")).id;
  await add([polo("M", 10)]);
  await add([polo("M", 10)], { test: true });
  await out(1, 1);
  await out(3, 2, { test: true, dept: testDept, recipient_department_id: testDept });
  const real = await billed(100), tst = await billed(100, 0, { test: true });

  assert.deepEqual(figures(await report(real, true)), { total: 100, setup: 0, charges: 20, stock_up: 80, carried: [0, 0] });
  const t = await report(tst, true);
  assert.deepEqual([figures(t).charges, t.report.is_test, t.lines[0].dept_name], [60, true, "Test Department"]);

  // A high-vis invoice's report sees only high-vis check outs, and the program's sees none of those.
  await tx("receive", 5); await tx("checkout", -1, { unit_cost: 10 });
  const hv = (await s.one("insert into apparel.invoices (vendor, file_path, file_name, doc_type, total, uploaded_by) values ('V', 'x/hv.pdf', 'hv.pdf', 'invoice', 50, (select user_id from apparel.app_users where role = 'admin' limit 1)) returning id")).id;
  const hvReport = (await s.one("select apparel.coding_report($1) r", [hv])).r;
  assert.deepEqual([Number(hvReport.report.charges_total), hvReport.lines.length], [10, 1]);
  assert.equal((await s.one("select count(*)::int n from apparel.coding_reports")).n, 0);

  // Clearing test data works with a saved test report in the way, and leaves the real one.
  const cleared = (await s.one("select apparel.program_clear_test() r")).r;
  assert.deepEqual({ give_outs: cleared.give_outs, items: cleared.items, documents: cleared.documents }, { give_outs: 1, items: 1, documents: 1 });
  assert.deepEqual(await s.q("select is_test from apparel.program_coding_reports"), [{ is_test: false }]);
  assert.deepEqual(await stock(), { M: 9 });
});

test("Employee Apparel Add items: a new item takes the cost on its line, and an item that exists keeps its own", async () => {
  const { s, admin, add, polo } = await programSetup();
  const costs = async () => Object.fromEntries((await s.q("select size, unit_cost from apparel.program_items where not is_test order by size")).map((r) => [r.size, r.unit_cost === null ? null : Number(r.unit_cost)]));

  // Add items sends a cost only where one was typed: bigger sizes can cost more, and a cost can be left out.
  assert.equal((await add([polo("M", 3, { unit_cost: 16.5 }), polo("2XL", 2, { unit_cost: 18.5 }), polo("L", 1, { unit_cost: null }), polo("S", 1)])).items_created, 4);
  assert.deepEqual(await costs(), { "2XL": 18.5, L: null, M: 16.5, S: null });

  // Adding more of an item never changes its cost, whatever the line carries and however the item is named.
  const m = (await s.one("select id from apparel.program_items where not is_test and size = 'M'")).id;
  await add([{ item_id: m, qty: 1, unit_cost: 99 }, polo("2XL", 1, { unit_cost: 99 }), polo("L", 1, { unit_cost: 99 })]);
  assert.deepEqual(await costs(), { "2XL": 18.5, L: null, M: 16.5, S: null });

  // A cost typed for an item that exists is saved by the page as an edit of the item, which only an admin can make.
  await s.as(admin, () => s.q("update apparel.program_items set unit_cost = 17 where id = $1", [m]));
  assert.equal((await costs()).M, 17);
  assert.match(await s.fails(() => add([polo("XS", 1, { unit_cost: -1 })])), /program_items_unit_cost_check|violates check/, "never a cost below zero");
  assert.match(await s.fails(() => s.as(admin, () => s.q("update apparel.program_items set unit_cost = -1 where id = $1", [m]))), /program_items_unit_cost_check|violates check/);
  assert.equal((await costs()).XS, undefined, "and nothing was made");
});

test("Employee Apparel program year: the same style, colour and size in two years are two items, each with its own count", async () => {
  const { s, admin, add, polo, setCount } = await programSetup();
  const byYear = async (size = "M") => Object.fromEntries((await s.q(`select coalesce(i.program_year::text, 'none') y, coalesce(sum(m.qty_change), 0)::int n
    from apparel.program_items i left join apparel.program_moves m on m.item_id = i.id where not i.is_test and i.size = $1 group by 1`, [size])).map((r) => [r.y, r.n]));
  const idOf = async (year, size = "M") => (await s.one("select id from apparel.program_items where not is_test and size = $1 and coalesce(program_year, 0) = $2", [size, year || 0])).id;

  assert.equal((await add([polo("M", 3, { program_year: 2025 })])).items_created, 1);
  assert.equal((await add([polo("M", 10, { program_year: 2027 })])).items_created, 1, "the same polo in a later year is a new item");
  assert.equal((await add([polo("M", 1)])).items_created, 1, "and so is one with no year");
  assert.deepEqual(await byYear(), { 2025: 3, 2027: 10, none: 1 });

  // Adding again finds the item in its own year, however the year and the style are typed.
  assert.equal((await add([{ ...polo("m", 2), style_no: " ZZ100 ", color: "navy", program_year: "2025" }, polo("M", 4, { program_year: null }), polo("M", 1, { program_year: "" })])).items_created, 0);
  assert.deepEqual(await byYear(), { 2025: 5, 2027: 10, none: 6 });
  // A line that names an item by its id is that item, whatever year the line carries.
  await add([{ item_id: await idOf(2027), qty: 1, program_year: 2025 }]);
  assert.deepEqual(await byYear(), { 2025: 5, 2027: 11, none: 6 });
  // Each year's item has its own count to set.
  await setCount(await idOf(2025), 2);
  assert.deepEqual(await byYear(), { 2025: 2, 2027: 11, none: 6 });

  // Only a real year, or none.
  for (const bad of ["27", "next", 1999, 2101, "20 27"])
    assert.match(await s.fails(() => add([polo("L", 1, { program_year: bad })])), /program year that is not a year/, `year ${bad}`);
  assert.deepEqual(await byYear("L"), {}, "nothing was made");

  // From the page: an item's year can change, but not onto an item that is already there.
  const none = await idOf(null);
  await s.as(admin, async () => {
    assert.match(await s.fails(() => s.q("update apparel.program_items set program_year = 2025 where id = $1", [none])), /program_items_identity_key/);
    await s.q("update apparel.program_items set program_year = 2026 where id = $1", [none]);
  });
  assert.deepEqual(await byYear(), { 2025: 2, 2026: 6, 2027: 11 });
  // Test mode has its own: the same polo and year there is another item again.
  assert.equal((await add([polo("M", 1, { program_year: 2027 })], { test: true })).items_created, 1);
});

test("Employee Apparel program year: a packing slip and an invoice work in the year their lines carry, and leave other years alone", async () => {
  const { db, s, add, polo, doc, receive, invoice } = await programSetup();
  const rows = async () => (await s.q(`select i.size, i.program_year y, coalesce(sum(m.qty_change), 0)::int n, i.unit_cost::float c
    from apparel.program_items i left join apparel.program_moves m on m.item_id = i.id where not i.is_test group by i.id order by i.size, i.program_year`)).map((r) => [r.size, r.y, r.n, r.c]);
  await add([polo("M", 3, { program_year: 2025, unit_cost: 14 })]);

  // The 2027 order: M again, and L for the first time.
  const slip = await receive(await doc("packing_slip"), [polo("M", 10, { program_year: 2027 }), polo("L", 4, { program_year: 2027 })]);
  assert.deepEqual([slip.items_created, slip.pieces], [2, 14]);
  assert.deepEqual(await rows(), [["L", 2027, 4, null], ["M", 2025, 3, 14], ["M", 2027, 10, null]]);

  // Its invoice sets the cost of the 2027 items only. A line for a year that has no such item makes one, with nothing on hand.
  const inv = await invoice(await doc("invoice"), [polo("M", 10, { program_year: 2027, new_cost: 16.5 }), polo("L", 4, { program_year: 2027, new_cost: 16.5 }), polo("M", 1, { program_year: 2026, new_cost: 15 })]);
  assert.deepEqual([inv.costs_set, inv.items_created], [3, 1]);
  assert.deepEqual(await rows(), [["L", 2027, 4, 16.5], ["M", 2025, 3, 14], ["M", 2026, 0, 15], ["M", 2027, 10, 16.5]]);

  // The paperwork file holds the older line matching, which ignores the year: run again by mistake, a 2028 line lands on
  // an older year's item. Running this file again after it puts the year back.
  assert.equal(await rerun(db, "20261214120000_employee_apparel_paperwork"), null);
  await receive(await doc("packing_slip"), [polo("L", 1, { program_year: 2028 })], { header: { order_no: "SO-2" } });
  assert.deepEqual((await rows()).filter((r) => r[0] === "L"), [["L", 2027, 5, 16.5]], "the old function added it to 2027's");
  assert.equal(await rerun(db, "20261214230000_employee_apparel_program_year"), null);
  await receive(await doc("packing_slip"), [polo("L", 1, { program_year: 2028 })], { header: { order_no: "SO-3" } });
  assert.deepEqual((await rows()).filter((r) => r[0] === "L"), [["L", 2027, 5, 16.5], ["L", 2028, 1, null]]);
});

// Item photos (the owner, 2026-12-16): one per style number and colour, their files in a bucket of their own.
function photoHelpers(s) {
  const path = (n, test = false) => `program/${test ? "test/" : ""}00000000-0000-4000-8000-${String(n).padStart(12, "0")}.jpg`;
  const set = async (color, n, { test = false, style = "ZZ100", scope = "program", file } = {}) =>
    (await s.one("select apparel.set_item_photo($1, $2, $3, $4, $5) r", [scope, style, color, file ?? path(n, test), test])).r;
  // Each photo as [style number, colour, which file, test]
  const photos = async () => (await s.q("select item_key, color, file_path, is_test from apparel.item_photos order by is_test, upper(item_key), lower(coalesce(color, ''))"))
    .map((r) => [r.item_key.toUpperCase(), (r.color || "").toLowerCase(), Number(r.file_path.slice(-16, -4)), r.is_test]);
  return { path, set, photos };
}

test("Item photos: a style and colour has one photo, replacing it hands back the old file, and only admins can change them", async () => {
  const { s, admin, pat, add, polo } = await programSetup();
  const { path, set, photos } = photoHelpers(s);
  await add([polo("M", 3), polo("L", 1, { program_year: 2027 }), { ...polo("M", 1), color: "Black" }]);

  const first = await set("Navy", 1);
  assert.equal(first.old_path, null);
  assert.deepEqual(await set("Navy", 1), { id: first.id, old_path: null }, "the same save sent twice changes nothing");
  assert.deepEqual(await photos(), [["ZZ100", "navy", 1, false]]);
  // Replacing it, however the style and colour are typed, keeps one photo and says which file to delete.
  assert.deepEqual(await set(" navy ", 2, { style: "zz100" }), { id: first.id, old_path: path(1) });
  assert.deepEqual(await photos(), [["ZZ100", "navy", 2, false]]);
  // Another colour of the style has its own.
  const black = await set("Black", 3);
  assert.deepEqual(await photos(), [["ZZ100", "black", 3, false], ["ZZ100", "navy", 2, false]]);

  // Only for a style and colour there is an item of, and only a file where the page puts them.
  assert.match(await s.fails(() => set("Red", 4)), /no Employee Apparel item with that style number and colour/);
  assert.match(await s.fails(() => set("Navy", 4, { style: "" })), /needs the item's style number/);
  for (const file of ["program/photo.jpg", "program/../" + path(4), "apparel-invoices/" + path(4), path(4).replace(".jpg", ".png"), path(4, true), ""])
    assert.match(await s.fails(() => set("Navy", 4, { file })), /not where it should be/, `file ${file}`);
  assert.match(await s.fails(() => set("Navy", 4, { test: true, file: path(4) })), /not where it should be/, "a test photo can't sit with the real ones");
  assert.match(await s.fails(() => set("Navy", 4, { scope: "hivis", file: "hivis/" + path(4).slice(8) })), /Employee Apparel items only so far/);
  assert.match(await s.fails(() => s.q("insert into apparel.item_photos (scope, item_key, file_path) values ('other', 'A', 'x')")), /item_photos_scope_check|violates check/);
  assert.match(await s.fails(() => s.q("insert into apparel.item_photos (scope, item_key, color, file_path) values ('program', 'zz100', 'NAVY', 'x')")), /item_photos_subject_key/, "never two for one style and colour");
  assert.deepEqual(await photos(), [["ZZ100", "black", 3, false], ["ZZ100", "navy", 2, false]], "nothing changed");

  // Checkout users see none and change none.
  await s.as(pat, async () => {
    assert.equal((await s.q("select 1 from apparel.item_photos")).length, 0);
    assert.match(await s.fails(() => set("Navy", 5)), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.remove_item_photo($1)", [first.id])), /Only admins/);
    assert.match(await s.fails(() => s.q("select apparel.clear_test_item_photos('program')")), /Only admins/);
  });
  // An admin reads them from the page, and changes them only through the functions.
  await s.as(admin, async () => {
    assert.equal((await s.q("select 1 from apparel.item_photos")).length, 2);
    assert.match(await s.fails(() => s.q("insert into apparel.item_photos (scope, item_key, file_path) values ('program', 'ZZ100', 'x')")), /permission denied/);
    assert.match(await s.fails(() => s.q("update apparel.item_photos set file_path = 'x'")), /permission denied/);
    assert.match(await s.fails(() => s.q("delete from apparel.item_photos")), /permission denied/);
    assert.deepEqual((await s.one("select apparel.remove_item_photo($1) r", [black.id])).r, { removed: true, file_path: path(3) });
    assert.deepEqual((await s.one("select apparel.remove_item_photo($1) r", [black.id])).r, { removed: false, file_path: null }, "already gone");
  });
  assert.deepEqual(await photos(), [["ZZ100", "navy", 2, false]]);

  // The bucket: photos open by their exact link, small JPEG files only, and everything else on it is for admins.
  assert.deepEqual(await s.one("select public, file_size_limit::int as max, allowed_mime_types as types from storage.buckets where id = 'apparel-photos'"), { public: true, max: 1048576, types: ["image/jpeg"] });
  assert.equal((await s.one("select public from storage.buckets where id = 'apparel-invoices'")).public, false, "paperwork stays private");
  const rules = await s.q("select cmd, qual, with_check from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'apparel_photos_%' order by cmd");
  assert.deepEqual(rules.map((r) => r.cmd), ["DELETE", "INSERT", "SELECT", "UPDATE"]);
  for (const r of rules) assert.match(`${r.qual || ""} ${r.with_check || ""}`, /apparel-photos.*is_admin\(\)/s, `${r.cmd} is for admins, on this bucket only`);
});

test("Item photos: test and real are kept apart, clearing test photos leaves real ones, and a photo follows a renamed style or colour", async () => {
  const { db, s, admin, add, polo, itemId } = await programSetup();
  const { path, set, photos } = photoHelpers(s);
  await add([polo("M", 3), polo("L", 2)]);
  await add([polo("M", 1)], { test: true });
  await set("Navy", 1);
  await set("Navy", 2, { test: true });
  assert.deepEqual(await photos(), [["ZZ100", "navy", 1, false], ["ZZ100", "navy", 2, true]], "the same style and colour has one on each side of test mode");

  // Clearing test data takes the test photos and hands back their files; real ones stay.
  assert.deepEqual((await s.one("select apparel.clear_test_item_photos('program') r")).r, { file_paths: [path(2, true)] });
  assert.deepEqual((await s.one("select apparel.clear_test_item_photos('program') r")).r, { file_paths: [] });
  assert.deepEqual(await photos(), [["ZZ100", "navy", 1, false]]);

  // Edit changes one size's colour: the other size is still Navy, so the photo stays with Navy.
  const [m, l] = [await itemId("M"), await itemId("L")];
  const edit = (id, set) => s.as(admin, () => s.q(`update apparel.program_items set ${Object.keys(set).map((k, n) => `${k} = $${n + 2}`).join(", ")} where id = $1`, [id, ...Object.values(set)]));
  await edit(m, { color: "Dark Navy" });
  assert.deepEqual(await photos(), [["ZZ100", "navy", 1, false]]);
  // Capitals alone are not a change.
  await edit(l, { color: "NAVY", name: "Sample Polo II" });
  assert.deepEqual(await photos(), [["ZZ100", "navy", 1, false]]);
  // The last Navy one changes too: now the photo goes with them.
  await edit(l, { color: "Dark Navy" });
  assert.deepEqual(await photos(), [["ZZ100", "dark navy", 1, false]]);
  // A style number put right on every size at once takes the photo with it.
  await s.as(admin, () => s.q("update apparel.program_items set style_no = 'ZZ101' where style_no = 'ZZ100' and not is_test"));
  assert.deepEqual(await photos(), [["ZZ101", "dark navy", 1, false]]);

  // Where the new style and colour already have a photo, both are left as they are.
  await add([{ ...polo("S", 1), style_no: "ZZ101", color: "Black" }]);
  await set("Black", 3, { style: "ZZ101" });
  const sId = await itemId("S");
  await edit(sId, { color: "Dark Navy" });
  assert.deepEqual(await photos(), [["ZZ101", "black", 3, false], ["ZZ101", "dark navy", 1, false]]);

  // Run again, the file keeps every photo and still works.
  assert.equal(await rerun(db, "20261216120000_item_photos"), null);
  assert.deepEqual(await photos(), [["ZZ101", "black", 3, false], ["ZZ101", "dark navy", 1, false]]);
  assert.deepEqual(await set("Dark Navy", 4, { style: "ZZ101" }), { id: (await s.one("select id from apparel.item_photos where file_path = $1", [path(4)])).id, old_path: path(1) });
});

test("Employee Apparel: taking the boxes out keeps every item's count, and the first file can't be run again by mistake", async () => {
  // As it stood with boxes: 3 in one box and 4 in another, and one given out from the second.
  const db = await buildDatabase({ upTo: "20261210120000_employee_apparel_program" });
  const s = session(db);
  const dept = (await s.one("insert into apparel.departments (name, code) values ('Yard', '20') returning id")).id;
  const admin = await s.addUser("Ada", "admin", dept);
  await s.login(admin);
  const line = [{ style_no: "ZZ100", name: "Sample Polo", color: "Navy", size: "M", count: 3, employee_price: 25 }];
  const box1 = (await s.one("select apparel.program_count_box($1, $2) r", [{ name: "Box 1" }, line])).r.box_id;
  const box2 = (await s.one("select apparel.program_count_box($1, $2) r", [{ name: "Box 2" }, [{ ...line[0], count: 4 }]])).r.box_id;
  const item = (await s.one("select id from apparel.program_items")).id;
  await s.q("select apparel.program_give_out(gen_random_uuid(), $1, $2)", [{ recipient_name: "Jo Sample", recipient_department_id: dept, charge_type: "employee" }, [{ item_id: item, box_id: box2, qty: 1 }]]);
  assert.ok(box1);

  assert.equal(await rerun(db, "20261210180000_employee_apparel_no_boxes"), null);
  assert.deepEqual(await s.q("select item_id, qty from apparel.program_stock"), [{ item_id: item, qty: 6 }], "3 + 4 - 1");
  assert.equal((await s.one("select to_regclass('apparel.program_boxes') is null as gone")).gone, true);
  assert.equal((await s.one("select count(*)::int n from apparel.program_give_outs")).n, 1, "the give-out is kept");
  assert.match(await s.fails(() => s.q("select apparel.program_count_box($1, $2)", [{ name: "Box 1" }, line])), /does not exist/);
  await s.as(admin, async () => assert.equal((await s.q("select 1 from apparel.program_stock")).length, 1, "admins can still read the new view"));

  // Safe to run again; and the first file now stops and changes nothing.
  assert.equal(await rerun(db, "20261210180000_employee_apparel_no_boxes"), null);
  assert.deepEqual(await s.q("select item_id, qty from apparel.program_stock"), [{ item_id: item, qty: 6 }]);
  assert.match(await rerun(db, "20261210120000_employee_apparel_program"), /box_id/);
  assert.equal((await s.one("select to_regclass('apparel.program_boxes') is null as gone")).gone, true, "it didn't bring the boxes back");
});

/* ---------------- Runner ---------------- */

let failed = 0;
for (const t of tests) {
  try { await t.fn(); console.log(`ok    ${t.name}`); }
  catch (e) { failed++; console.log(`FAIL  ${t.name}\n      ${String(e.message).split("\n").join("\n      ")}`); }
}
console.log(failed ? `\n${failed} of ${tests.length} SQL tests failed` : `\nall ${tests.length} SQL tests passed`);
process.exit(failed ? 1 : 0);
