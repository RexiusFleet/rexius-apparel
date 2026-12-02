import assert from "node:assert/strict";
import { adminAddresses, buildMessage, day, esc, latestPerItem, planEmails, TEST_NOTE, type Alert, type AppUser, type LowItem } from "./message.ts";

const APP = "https://rexiusfleet.github.io/rexius-apparel/";
const alert = (o: Partial<Alert>): Alert => ({
  id: 1, item_id: "item-1", name: "High-Vis T-Shirt - Short Sleeve", size: "L", sku: "HV-SS-L",
  on_hand: 4, reorder_threshold: 5, is_test: false, triggered_by: "u-casey", created_at: "2026-11-02T15:00:00Z", ...o,
});
const users: AppUser[] = [
  { user_id: "u-andy", email: "andy@example.com", display_name: "Andy", role: "admin", active: true },
  { user_id: "u-jo", email: " Jo@Example.com ", display_name: "Jo", role: "admin", active: true },
  { user_id: "u-jo2", email: "jo@example.com", display_name: "Jo again", role: "admin", active: true },
  { user_id: "u-old", email: "old@example.com", display_name: "Old admin", role: "admin", active: false },
  { user_id: "u-noemail", email: null, display_name: "No email", role: "admin", active: true },
  { user_id: "u-casey", email: "casey@example.com", display_name: "Casey", role: "checkout", active: true },
];

// Recipients: active admins with an address, each once, never checkout users or inactive admins.
assert.deepEqual(adminAddresses(users), ["andy@example.com", "Jo@Example.com"]);

// One real item: one email to the admins, with the numbers in the subject.
let plan = planEmails([alert({})], users, APP);
assert.equal(plan.emails.length, 1);
assert.deepEqual(plan.emails[0].ids, [1]);
assert.deepEqual(plan.emails[0].to, ["andy@example.com", "Jo@Example.com"]);
assert.equal(plan.emails[0].subject, "Low stock: High-Vis T-Shirt - Short Sleeve L – 4 left (reorder at 5)");
assert.match(plan.emails[0].text, /^This item is now at or below its reorder point:\n\n- High-Vis T-Shirt - Short Sleeve L \(HV-SS-L\): 4 on hand, reorder at 5\n\nOpen the app: https:\/\/rexiusfleet\.github\.io\/rexius-apparel\/\n\nSent automatically by the Rexius Apparel app to its admins\. Replies to this address aren't read\.$/);
assert.ok(plan.emails[0].html.includes('<a href="https://rexiusfleet.github.io/rexius-apparel/"'));
assert.ok(!plan.emails[0].html.includes(TEST_NOTE) && !plan.emails[0].text.includes(TEST_NOTE));
assert.deepEqual(plan.skipped, []);
assert.deepEqual(plan.failed, []);

// No size: the subject leaves it out, and the HTML size cell is empty.
assert.equal(buildMessage([alert({ name: "Ball Cap", size: null, sku: "HV-CAP", on_hand: 0, reorder_threshold: 2 })], APP, false).subject,
  "Low stock: Ball Cap – 0 left (reorder at 2)");

// A check out that took several items down: one email listing them all, in the order given.
plan = planEmails([alert({ id: 7 }), alert({ id: 8, item_id: "item-2", size: "XL", sku: "HV-SS-XL", on_hand: 2, reorder_threshold: 3 })], users, APP);
assert.equal(plan.emails.length, 1);
assert.deepEqual(plan.emails[0].ids, [7, 8]);
assert.equal(plan.emails[0].subject, "Low stock: 2 items at their reorder point");
assert.ok(plan.emails[0].text.startsWith("These items are now at or below their reorder point:\n\n- High-Vis T-Shirt - Short Sleeve L (HV-SS-L): 4 on hand, reorder at 5\n- High-Vis T-Shirt - Short Sleeve XL (HV-SS-XL): 2 on hand, reorder at 3\n"));
assert.equal(plan.emails[0].html.match(/<tr>/g)?.length, 3);   // header + 2 items

// An item queued twice (a failed alert retried with a new drop) is listed once, with the latest numbers.
const twice = latestPerItem([alert({ id: 3, on_hand: 5 }), alert({ id: 9, on_hand: 1 }), alert({ id: 4, item_id: "item-2" })]);
assert.deepEqual(twice.map((a) => a.id), [9, 4]);
plan = planEmails([alert({ id: 3, on_hand: 5 }), alert({ id: 9, on_hand: 1 })], users, APP);
assert.deepEqual(plan.emails[0].ids, [3, 9]);   // both rows are marked sent
assert.equal(plan.emails[0].subject, "Low stock: High-Vis T-Shirt - Short Sleeve L – 1 left (reorder at 5)");

// Test items go only to the person who made the change, marked [TEST]; real ones still go to every admin.
plan = planEmails([
  alert({ id: 20 }),
  alert({ id: 21, item_id: "t-s", name: "Test Product", size: "S", sku: "TEST-S", on_hand: 2, reorder_threshold: 2, is_test: true, triggered_by: "u-andy" }),
  alert({ id: 22, item_id: "t-m", name: "Test Product", size: "M", sku: "TEST-M", on_hand: 1, reorder_threshold: 2, is_test: true, triggered_by: "u-andy" }),
], users, APP);
assert.equal(plan.emails.length, 2);
assert.deepEqual(plan.emails[0].ids, [20]);
assert.deepEqual(plan.emails[0].to, ["andy@example.com", "Jo@Example.com"]);
assert.deepEqual(plan.emails[1].ids, [21, 22]);
assert.deepEqual(plan.emails[1].to, ["andy@example.com"]);
assert.equal(plan.emails[1].subject, "[TEST] Low stock: 2 items at their reorder point");
assert.ok(plan.emails[1].text.startsWith(TEST_NOTE + "\n\n"));
assert.ok(plan.emails[1].text.endsWith("Sent automatically by the Rexius Apparel app from test mode. Replies to this address aren't read."));
assert.ok(plan.emails[1].html.includes(TEST_NOTE.replace("'", "&#39;")));
assert.equal(planEmails([alert({ is_test: true, triggered_by: "u-andy" })], users, APP).emails[0].subject,
  "[TEST] Low stock: High-Vis T-Shirt - Short Sleeve L – 4 left (reorder at 5)");

// Nobody to send to: real alerts fail (retried later), test alerts are skipped.
plan = planEmails([
  alert({ id: 30 }),
  alert({ id: 31, is_test: true, triggered_by: "u-old" }),
  alert({ id: 32, is_test: true, triggered_by: null }),
  alert({ id: 33, is_test: true, triggered_by: "u-noemail" }),
], users.filter((u) => u.role !== "admin" || !u.active || !u.email), APP);
assert.deepEqual(plan.emails, []);
assert.deepEqual(plan.failed.map((f) => f.ids), [[30]]);
assert.match(plan.failed[0].reason, /no active admins/);
assert.deepEqual(plan.skipped.map((s) => s.ids), [[31], [32], [33]]);   // one per person
assert.ok(plan.skipped.every((s) => s.reason.startsWith("Test alert:")));
assert.match(plan.skipped[1].reason, /signed-in/);
assert.deepEqual(planEmails([], users, APP), { emails: [], skipped: [], failed: [] });

// Everything from the database is escaped in the HTML.
assert.equal(esc(`<b>"Tom's" & co</b>`), "&lt;b&gt;&quot;Tom&#39;s&quot; &amp; co&lt;/b&gt;");
const nasty = buildMessage([alert({ name: "<script>x</script>", size: "M&L", sku: 'A"B' })], `https://example.com/?a=1&b="2"`, false);
assert.ok(!nasty.html.includes("<script>"));
assert.ok(nasty.html.includes("&lt;script&gt;x&lt;/script&gt;") && nasty.html.includes("M&amp;L") && nasty.html.includes("A&quot;B"));
assert.ok(nasty.html.includes('href="https://example.com/?a=1&amp;b=&quot;2&quot;"'));
assert.ok(nasty.text.includes("<script>x</script> M&L (A\"B)"));   // plain text stays as typed

// Refill: the rack is low but overflow has more. Its own subject and wording, with rack and overflow counts.
const refill = alert({ id: 30, on_hand: 29, reorder_threshold: 5, kind: "refill", overflow: 24 });
let msg = buildMessage([refill], APP, false);
assert.equal(msg.subject, "Refill from overflow: High-Vis T-Shirt - Short Sleeve L – 5 on the rack, 24 in overflow");
assert.ok(msg.text.startsWith("This item is low on the rack, with more in overflow to bring over:\n\n- High-Vis T-Shirt - Short Sleeve L (HV-SS-L): 5 on the rack, 24 in overflow, refill at 5\n\nOpen the app: "));
assert.ok(!msg.text.includes("reorder point"));
assert.ok(msg.html.includes(">On the rack</th>") && msg.html.includes(">In overflow</th>") && !msg.html.includes(">On hand</th>"));
assert.equal(buildMessage([refill, alert({ id: 31, item_id: "item-2", on_hand: 12, overflow: 9, kind: "refill" })], APP, true).subject,
  "[TEST] Refill from overflow: 2 items low on the rack");

// Mixed: one to reorder, one to refill. Two sections, reorder first.
msg = buildMessage([refill, alert({ id: 32, item_id: "item-2", size: "XL", sku: "HV-SS-XL", on_hand: 3 })], APP, false);
assert.equal(msg.subject, "Low stock: 1 item to reorder, 1 to refill from overflow");
assert.ok(msg.text.indexOf("This item is now at or below its reorder point:") < msg.text.indexOf("This item is low on the rack"));
assert.equal(msg.html.match(/<table/g)?.length, 2);

// Low with some of it still boxed: says so, and the HTML gains the overflow column.
msg = buildMessage([alert({ id: 33, on_hand: 4, overflow: 3, kind: "low" })], APP, false);
assert.equal(msg.subject, "Low stock: High-Vis T-Shirt - Short Sleeve L – 4 left (reorder at 5)");
assert.ok(msg.text.includes("): 4 on hand (3 of them in overflow), reorder at 5"));
assert.ok(msg.html.includes(">Of those, in overflow</th>"));
assert.ok(!buildMessage([alert({})], APP, false).html.includes("overflow"));

// Reminders: their own subject and section, saying when the item was last emailed (in Pacific time).
assert.equal(day("2026-11-25T03:00:00Z"), "Nov 24");
const rem = alert({ id: 40, on_hand: 3, reminder: true, last_emailed: "2026-11-25T16:00:00Z" });
msg = buildMessage([rem], APP, false);
assert.equal(msg.subject, "Reminder: High-Vis T-Shirt - Short Sleeve L still low – 3 left (reorder at 5)");
assert.ok(msg.text.startsWith("Reminder: this item is still low, a week or more after the last email about it:\n\n- High-Vis T-Shirt - Short Sleeve L (HV-SS-L): 3 on hand, reorder at 5; last emailed Nov 25\n\nOpen the app: "));
assert.ok(msg.html.includes(">Last emailed</th>") && msg.html.includes(">Nov 25</td>") && !msg.html.includes(">Note</th>"));
const remRefill = alert({ id: 41, item_id: "item-2", size: "XL", sku: "HV-SS-XL", on_hand: 20, overflow: 16, kind: "refill", reminder: true });
assert.equal(buildMessage([remRefill], APP, true).subject, "[TEST] Reminder: refill High-Vis T-Shirt - Short Sleeve XL from overflow – 4 on the rack");
assert.equal(buildMessage([rem, remRefill], APP, false).subject, "Reminder: 2 items still low or to refill");
msg = buildMessage([rem, remRefill], APP, false);
assert.ok(msg.text.includes("- High-Vis T-Shirt - Short Sleeve XL (HV-SS-XL): 4 on the rack, 16 in overflow, refill at 5\n"));
assert.ok(msg.html.includes(">4 on the rack, 16 in overflow: refill</td>"));
// A new drop and a reminder in one email: the drop leads, the reminder follows.
msg = buildMessage([alert({ id: 42, item_id: "item-3", sku: "HV-X" }), rem], APP, false);
assert.equal(msg.subject, "Low stock: High-Vis T-Shirt - Short Sleeve L – 4 left (reorder at 5) (plus 1 reminder)");
assert.ok(msg.text.indexOf("This item is now at or below") < msg.text.indexOf("Reminder: this item"));
assert.equal(msg.html.match(/<table/g)?.length, 2);

// Also low stock: every email lists what else is low, real items in real emails and test items in test ones,
// leaving out the items the email is already about.
const low = (o: Partial<LowItem>): LowItem => ({ item_id: "item-9", name: "Beanie – Grey", size: "OS", sku: "BN-GREY-OS", on_hand: 1, reorder_threshold: 2, overflow: 0, is_test: false, kind: "low", last_emailed: null, ...o });
const lowNow = [
  low({}),
  low({ item_id: "item-1" }),   // the item the alert is about
  low({ item_id: "item-8", name: "Vest", size: "L", sku: "V-L", on_hand: 9, overflow: 8, kind: "refill", last_emailed: "2026-11-20T18:00:00Z" }),
  low({ item_id: "t-s", name: "Test Product", size: "S", sku: "TEST-S", is_test: true }),
];
plan = planEmails([alert({ id: 50 }), alert({ id: 51, item_id: "t-m", sku: "TEST-M", is_test: true, triggered_by: "u-andy" })], users, APP, lowNow);
const [realEmail, testEmail] = plan.emails;
assert.ok(realEmail.text.includes("\n\nAlso low stock right now:\n\n- Beanie – Grey OS (BN-GREY-OS): 1 on hand, reorder at 2\n- Vest L (V-L): 1 on the rack, 8 in overflow, refill at 2; last emailed Nov 20\n\nOpen the app: "));
assert.ok(!realEmail.text.includes("TEST-S"));
assert.equal(realEmail.text.match(/HV-SS-L/g)?.length, 1, "not listed again under Also low stock");
assert.equal(realEmail.subject, "Low stock: High-Vis T-Shirt - Short Sleeve L – 4 left (reorder at 5)", "the subject is only about the alert");
assert.ok(realEmail.html.includes(">Also low stock right now:</p>") && realEmail.html.includes(">Note</th>") && realEmail.html.includes(">Last emailed</th>"));
assert.ok(testEmail.text.includes("Also low stock right now:\n\n- Test Product S (TEST-S): 1 on hand, reorder at 2\n"));
assert.ok(!testEmail.text.includes("BN-GREY-OS"));
assert.ok(!buildMessage([alert({})], APP, false).text.includes("Also low"), "nothing else low: no section");

// On order: said in the reminder and "Also low stock" lines, with the note, in the text and the HTML.
msg = buildMessage([alert({ id: 60, reminder: true, on_order_at: "2026-12-01T18:00:00Z", on_order_note: "due Dec 10" })], APP, false,
  [low({ on_order_at: "2026-12-02T18:00:00Z" })]);
assert.ok(msg.text.includes("): 4 on hand, reorder at 5; on order since Dec 1 (due Dec 10)\n"));
assert.ok(msg.text.includes("- Beanie – Grey OS (BN-GREY-OS): 1 on hand, reorder at 2; on order since Dec 2\n"));
assert.ok(msg.html.includes(">on order since Dec 1 (due Dec 10)</td>") && msg.html.includes(">on order since Dec 2</td>"));
msg = buildMessage([alert({ id: 61, reminder: true, kind: "refill", on_hand: 20, overflow: 16, on_order_at: "2026-12-01T18:00:00Z" })], APP, false);
assert.ok(msg.html.includes(">4 on the rack, 16 in overflow: refill; on order since Dec 1</td>"));

console.log("message tests passed");
