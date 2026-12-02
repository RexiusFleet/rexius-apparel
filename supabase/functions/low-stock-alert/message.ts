// Low-stock email grouping and wording for the low-stock-alert function.
//
// No imports, so it runs under plain Node for the tests:
//   node supabase/functions/low-stock-alert/message.test.ts

/** A queued alert, as apparel.claim_low_stock_alerts() returns it. */
export type Alert = {
  id: number;
  item_id: string;
  name: string;
  size: string | null;
  sku: string;
  on_hand: number;
  reorder_threshold: number;
  is_test: boolean;
  triggered_by: string | null;
  created_at: string;
  /** "low": rack and overflow together are at the reorder point. "refill": only the rack is, and overflow has more. Missing means "low". */
  kind?: "low" | "refill";
  /** How many of on_hand are boxed in overflow. */
  overflow?: number;
  /** A weekly reminder about an item that is still low, rather than a new drop. */
  reminder?: boolean;
  /** When an email about this item last went out (any earlier alert), if ever. */
  last_emailed?: string | null;
  /** When an admin marked it on order (reorder placed), and their note. */
  on_order_at?: string | null;
  on_order_note?: string | null;
};

/** An item that is Low or needs a Refill right now, as apparel.low_stock_items() returns it. */
export type LowItem = {
  item_id: string;
  name: string;
  size: string | null;
  sku: string;
  on_hand: number;
  reorder_threshold: number;
  overflow?: number;
  is_test: boolean;
  kind?: "low" | "refill";
  last_emailed?: string | null;
  on_order_at?: string | null;
  on_order_note?: string | null;
};

/** What a line about an item needs: an alert, or one of the items listed under "Also low stock". */
type Line = Pick<Alert, "name" | "size" | "sku" | "on_hand" | "reorder_threshold" | "kind" | "overflow" | "last_emailed" | "on_order_at" | "on_order_note">;

/** An app user, as apparel.admin_list_users() returns it. */
export type AppUser = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string;
  active: boolean;
};

export type Message = { subject: string; text: string; html: string };
export type Email = Message & { ids: number[]; to: string[] };
export type Outcome = { ids: number[]; reason: string };
export type Plan = { emails: Email[]; skipped: Outcome[]; failed: Outcome[] };

export const TEST_NOTE = "This is a test alert from test mode, for a test item. Only you got it; real alerts go to every admin.";

/**
 * Splits the claimed alerts into emails. Real items: one email to every active
 * admin. Test items: one email per person who made the change, to them only.
 * Real alerts with no admin to send to fail (and are retried later); test
 * alerts with nobody to send to are skipped.
 *
 * lowNow is everything Low or needing a Refill right now: each email lists the
 * ones it isn't already about under "Also low stock" (real items in real
 * emails, test items in test emails).
 */
export function planEmails(alerts: Alert[], users: AppUser[], appUrl: string, lowNow: LowItem[] = []): Plan {
  const plan: Plan = { emails: [], skipped: [], failed: [] };
  const alsoFor = (list: Alert[], isTest: boolean) => {
    const inEmail = new Set(list.map((a) => a.item_id));
    return lowNow.filter((l) => !!l.is_test === isTest && !inEmail.has(l.item_id));
  };

  const real = alerts.filter((a) => !a.is_test);
  if (real.length) {
    const ids = real.map((a) => a.id);
    const to = adminAddresses(users);
    if (to.length) plan.emails.push({ ids, to, ...buildMessage(real, appUrl, false, alsoFor(real, false)) });
    else plan.failed.push({ ids, reason: "There are no active admins with an email address to send it to." });
  }

  const testByPerson = new Map<string, Alert[]>();
  for (const a of alerts) {
    if (!a.is_test) continue;
    const key = a.triggered_by ?? "";
    const list = testByPerson.get(key);
    if (list) list.push(a);
    else testByPerson.set(key, [a]);
  }
  for (const [userId, list] of testByPerson) {
    const ids = list.map((a) => a.id);
    const email = userId ? (users.find((u) => u.user_id === userId && u.active)?.email ?? "").trim() : "";
    if (email) plan.emails.push({ ids, to: [email], ...buildMessage(list, appUrl, true, alsoFor(list, true)) });
    else {
      plan.skipped.push({
        ids,
        reason: userId
          ? "Test alert: the person who made the change isn't an active app user with an email address."
          : "Test alert: the change wasn't made by a signed-in app user, so there was nobody to send it to.",
      });
    }
  }
  return plan;
}

/** Active admins' addresses, each once. */
export function adminAddresses(users: AppUser[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of users) {
    const email = (u.email ?? "").trim();
    if (!u.active || u.role !== "admin" || !email || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    out.push(email);
  }
  return out;
}

/** Subject, plain text and HTML for one email about these alerts, with anything else low listed after them. */
export function buildMessage(alerts: Alert[], appUrl: string, isTest: boolean, also: LowItem[] = []): Message {
  const items = latestPerItem(alerts);
  return { subject: subjectFor(items, isTest), text: textBody(items, appUrl, isTest, also), html: htmlBody(items, appUrl, isTest, also) };
}

/** One line per item, in the order given. An item queued twice (a retry plus a new drop) shows its latest numbers. */
export function latestPerItem(alerts: Alert[]): Alert[] {
  const byItem = new Map<string, Alert>();
  for (const a of alerts) {
    const prev = byItem.get(a.item_id);
    if (!prev || a.id > prev.id) byItem.set(a.item_id, a);
  }
  return [...byItem.values()];
}

const itemName = (a: Line) => (a.size ? `${a.name} ${a.size}` : a.name);
const overflowOf = (a: Line) => a.overflow ?? 0;
const isRefill = (a: Line) => a.kind === "refill";
const rackOf = (a: Line) => a.on_hand - overflowOf(a);
const count = (n: number, word: string) => `${n} ${n === 1 ? word : word + "s"}`;
const isReminder = (a: Alert) => !!a.reminder;

/** "Nov 25", in Pacific time, where the app is used. */
export function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
}

export function subjectFor(items: Alert[], isTest: boolean): string {
  const prefix = isTest ? "[TEST] " : "";
  const fresh = items.filter((a) => !isReminder(a));
  const reminders = items.length - fresh.length;
  if (!fresh.length) return prefix + reminderSubject(items);
  const subject = newSubject(fresh, prefix);
  return reminders ? `${subject} (plus ${count(reminders, "reminder")})` : subject;
}

function reminderSubject(items: Alert[]): string {
  const refill = items.filter(isRefill).length;
  if (items.length === 1) {
    const a = items[0];
    return refill
      ? `Reminder: refill ${itemName(a)} from overflow – ${rackOf(a)} on the rack`
      : `Reminder: ${itemName(a)} still low – ${a.on_hand} left (reorder at ${a.reorder_threshold})`;
  }
  if (refill === items.length) return `Reminder: ${items.length} items still to refill from overflow`;
  return `Reminder: ${items.length} items still low${refill ? " or to refill" : ""}`;
}

function newSubject(items: Alert[], prefix: string): string {
  const refill = items.filter(isRefill).length;
  const low = items.length - refill;
  if (items.length === 1) {
    const a = items[0];
    return refill
      ? `${prefix}Refill from overflow: ${itemName(a)} – ${rackOf(a)} on the rack, ${overflowOf(a)} in overflow`
      : `${prefix}Low stock: ${itemName(a)} – ${a.on_hand} left (reorder at ${a.reorder_threshold})`;
  }
  if (!refill) return `${prefix}Low stock: ${items.length} items at their reorder point`;
  if (!low) return `${prefix}Refill from overflow: ${refill} items low on the rack`;
  return `${prefix}Low stock: ${count(low, "item")} to reorder, ${refill} to refill from overflow`;
}

function intro(count: number): string {
  return count === 1 ? "This item is now at or below its reorder point:" : "These items are now at or below their reorder point:";
}

function refillIntro(count: number): string {
  return count === 1
    ? "This item is low on the rack, with more in overflow to bring over:"
    : "These items are low on the rack, with more in overflow to bring over:";
}

function reminderIntro(count: number): string {
  return count === 1
    ? "Reminder: this item is still low, a week or more after the last email about it:"
    : "Reminder: these items are still low, a week or more after the last email about them:";
}

const ALSO_INTRO = "Also low stock right now:";

function footer(isTest: boolean): string {
  return isTest
    ? "Sent automatically by the Rexius Apparel app from test mode. Replies to this address aren't read."
    : "Sent automatically by the Rexius Apparel app to its admins. Replies to this address aren't read.";
}

const lowLine = (a: Line) => {
  const boxed = overflowOf(a) > 0 ? ` (${overflowOf(a)} of them in overflow)` : "";
  return `- ${itemName(a)} (${a.sku}): ${a.on_hand} on hand${boxed}, reorder at ${a.reorder_threshold}`;
};
const refillLine = (a: Line) => `- ${itemName(a)} (${a.sku}): ${rackOf(a)} on the rack, ${overflowOf(a)} in overflow, refill at ${a.reorder_threshold}`;
/** "on order since Dec 1 (due Dec 10)", or "" when it isn't on order. */
const onOrder = (a: Line) => (a.on_order_at ? `on order since ${day(a.on_order_at)}${a.on_order_note ? ` (${a.on_order_note})` : ""}` : "");
/** A line in the reminder and "Also low stock" lists, which mix both kinds and say when it was last emailed and whether it's on order. */
const statusLine = (a: Line) =>
  (isRefill(a) ? refillLine(a) : lowLine(a)) + (a.last_emailed ? `; last emailed ${day(a.last_emailed)}` : "") + (onOrder(a) ? `; ${onOrder(a)}` : "");

export function textBody(items: Alert[], appUrl: string, isTest: boolean, also: LowItem[] = []): string {
  const fresh = items.filter((a) => !isReminder(a));
  const low = fresh.filter((a) => !isRefill(a));
  const refill = fresh.filter(isRefill);
  const reminders = items.filter(isReminder);
  const lines: string[] = [];
  if (isTest) lines.push(TEST_NOTE, "");
  if (low.length) lines.push(intro(low.length), "", ...low.map(lowLine), "");
  if (refill.length) lines.push(refillIntro(refill.length), "", ...refill.map(refillLine), "");
  if (reminders.length) lines.push(reminderIntro(reminders.length), "", ...reminders.map(statusLine), "");
  if (also.length) lines.push(ALSO_INTRO, "", ...also.map(statusLine), "");
  lines.push(`Open the app: ${appUrl}`, "", footer(isTest));
  return lines.join("\n");
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

// Inline styles only, and plain tables, so it looks the same in Outlook and Gmail.
export function htmlBody(items: Alert[], appUrl: string, isTest: boolean, also: LowItem[] = []): string {
  const th = "padding:6px 14px 6px 0;border-bottom:2px solid #4E4E50;font-weight:bold;";
  const td = "padding:6px 14px 6px 0;border-bottom:1px solid #CCD3CD;";
  const head = (label: string, align: string) => `<th align="${align}" style="${th}text-align:${align};">${label}</th>`;
  const cell = (value: string, align: string, bold = false) =>
    `<td align="${align}" style="${td}text-align:${align};">${bold ? `<strong>${esc(value)}</strong>` : esc(value)}</td>`;
  const table = (heads: string, rows: string) =>
    `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:14px;">
<tr>${heads}</tr>
${rows}
</table>`;
  const item = (a: Line) => `${cell(a.name, "left")}${cell(a.size ?? "", "left")}${cell(a.sku, "left")}`;
  const itemHeads = `${head("Item", "left")}${head("Size", "left")}${head("SKU", "left")}`;
  const sections: string[] = [];
  const para = (text: string) => `<p style="margin:${sections.length ? "20px" : "0"} 0 12px;">${esc(text)}</p>`;
  const fresh = items.filter((a) => !isReminder(a));

  const low = fresh.filter((a) => !isRefill(a));
  if (low.length) {
    // The overflow column only shows when one of these items has some boxed up.
    const boxed = low.some((a) => overflowOf(a) > 0);
    const rows = low
      .map((a) => `<tr>${item(a)}${cell(String(a.on_hand), "right", true)}${boxed ? cell(String(overflowOf(a)), "right") : ""}${cell(String(a.reorder_threshold), "right")}</tr>`)
      .join("\n");
    sections.push(`${para(intro(low.length))}
${table(`${itemHeads}${head("On hand", "right")}${boxed ? head("Of those, in overflow", "right") : ""}${head("Reorder at", "right")}`, rows)}`);
  }

  const refill = fresh.filter(isRefill);
  if (refill.length) {
    const rows = refill
      .map((a) => `<tr>${item(a)}${cell(String(rackOf(a)), "right", true)}${cell(String(overflowOf(a)), "right")}${cell(String(a.reorder_threshold), "right")}</tr>`)
      .join("\n");
    sections.push(`${para(refillIntro(refill.length))}
${table(`${itemHeads}${head("On the rack", "right")}${head("In overflow", "right")}${head("Refill at", "right")}`, rows)}`);
  }

  // Reminders and "Also low stock" mix both kinds: a Note column says which need a refill, and the
  // Last emailed column shows when there's a date to show.
  const statusTable = (list: Line[]) => {
    const note = (a: Line) =>
      [isRefill(a) ? `${rackOf(a)} on the rack, ${overflowOf(a)} in overflow: refill` : overflowOf(a) > 0 ? `${overflowOf(a)} of them in overflow` : "", onOrder(a)]
        .filter(Boolean).join("; ");
    const notes = list.some((a) => note(a));
    const dates = list.some((a) => a.last_emailed);
    const rows = list
      .map((a) => `<tr>${item(a)}${cell(String(a.on_hand), "right", true)}${cell(String(a.reorder_threshold), "right")}${notes ? cell(note(a), "left") : ""}${dates ? cell(a.last_emailed ? day(a.last_emailed) : "", "left") : ""}</tr>`)
      .join("\n");
    return table(`${itemHeads}${head("On hand", "right")}${head("Reorder at", "right")}${notes ? head("Note", "left") : ""}${dates ? head("Last emailed", "left") : ""}`, rows);
  };
  const reminders = items.filter(isReminder);
  if (reminders.length) sections.push(`${para(reminderIntro(reminders.length))}\n${statusTable(reminders)}`);
  if (also.length) sections.push(`${para(ALSO_INTRO)}\n${statusTable(also)}`);

  return `<!doctype html>
<html><body style="margin:0;padding:16px;background:#FFFFFF;color:#2A2D2C;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.4;">
${isTest ? `<p style="margin:0 0 12px;padding:8px 12px;background:#FCEBDD;border-left:4px solid #E4621B;">${esc(TEST_NOTE)}</p>\n` : ""}${sections.join("\n")}
<p style="margin:16px 0;"><a href="${esc(appUrl)}" style="color:#3C7235;font-weight:bold;">Open Rexius Apparel</a></p>
<p style="margin:16px 0 0;color:#6F7572;font-size:12px;">${esc(footer(isTest))}</p>
</body></html>`;
}
