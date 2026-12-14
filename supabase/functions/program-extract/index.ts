// Rexius Apparel — program-extract Edge Function
//
// Reads a packing slip or invoice for the Employee Apparel Program (a PDF or
// photo already uploaded to the private "apparel-invoices" bucket, under
// program/) with Claude, and returns its header and one row per garment,
// colour and size. It is the program's own copy of invoice-extract, so that
// nothing about reading high-vis paperwork changes: it reads
// apparel.program_documents and matches against apparel.program_items, never
// apparel.invoices or apparel.items.
//
//   packing_slip  what arrived. One slip covers employees' own orders and the
//                 extras together, so the page asks how many of each line go
//                 into stock (apparel.program_receive_slip). No costs.
//   invoice       what it cost. The page sets each item's cost (what a
//                 department is charged) to the garment price plus its share
//                 of logo charges (apparel.program_apply_invoice). No stock,
//                 and never the employee price.
//
// Request:  POST /functions/v1/program-extract
//           Authorization: Bearer <caller's Supabase access token>
//           apikey: <anon key>
//           body: { "document_id": "<uuid of apparel.program_documents row>",
//                   "include_test": false }
//
// include_test is the page's test mode: true reads a test document against the
// test items only, false (the default) a real one against the real items only.
//
// Response: {
//   doc_type: "packing_slip" | "invoice",                    (what we asked for)
//   header: { document_type, vendor, invoice_no, order_no, date, subtotal, total },
//   lines: [{ description, style_no, name, color, size, group, qty, qty_ordered,
//             unit_cost, base_unit_cost, decoration_per_unit, line_total,
//             item_id, confidence: "high" | "medium" | "low" | "none", note }],
//   charges: { decoration, setup, decoration_total, setup_total, units, grouped, unassigned },
//   other_charges: [{ description, amount }],
//   notes: string
// }
//
// The app keeps one item per style number, colour, size and program year, but a
// garment is the same garment in every year, so the catalog the model sees lists
// each style number, colour and size once (the newest year's). item_id is set
// only when the model picked a garment that is in that catalog: it says which
// garment a line is, not which year. The page finds or makes that garment's item
// in the program year being worked on; it also matches by style number, colour
// and size, and anything else is offered as a new item. Nothing is written to the
// database here: the page does that after review.
//
// Secrets: ANTHROPIC_API_KEY_APPAREL (the same one invoice-extract uses), plus
// the SUPABASE_* variables Supabase injects. Deployed with gateway JWT
// verification off (supabase/config.toml); the function verifies the token
// itself and requires an active admin.

import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2.45.4";
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { zodOutputFormat } from "npm:@anthropic-ai/sdk@1.3.0/helpers/zod";
import { z } from "npm:zod@3.25.76/v4";
import { spreadCharges } from "../invoice-extract/spread.ts";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANTHROPIC_API_KEY_APPAREL = Deno.env.get("ANTHROPIC_API_KEY_APPAREL") ?? "";

const BUCKET = "apparel-invoices";
const MODEL = "claude-opus-5-5";
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const ALLOWED_ORIGINS = new Set<string>([
  "https://rexiusfleet.github.io",
  ...(Deno.env.get("APPAREL_EXTRA_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
  });
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const adminOpts = { ...noSession, db: { schema: "apparel" } };

async function requireCaller(req: Request): Promise<User> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("Authorization") ?? "");
  if (!m) throw new HttpError(401, "Missing Authorization: Bearer <access token> header.");
  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, noSession);
  const { data, error } = await anon.auth.getUser(m[1].trim());
  if (error || !data?.user) throw new HttpError(401, "Your session is invalid or has expired. Sign in again.");
  return data.user;
}

async function requireActiveAdmin(admin: SupabaseClient, user: User): Promise<void> {
  const { data, error } = await admin.from("app_users").select("role, active").eq("user_id", user.id).maybeSingle();
  if (error) throw new HttpError(500, `Couldn't read apparel.app_users: ${error.message}`);
  if (!data || !data.active || data.role !== "admin") throw new HttpError(403, "Only active apparel admins can read Employee Apparel paperwork.");
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

// ---------------------------------------------------------------------------
// What we ask Claude for
// ---------------------------------------------------------------------------

// The API allows at most 16 union-typed properties (nullable fields count) in an
// output schema. So text fields are plain strings with "" for "none", turned back
// into null by blankToNull() below, and only the numbers are nullable (5 here).
const Line = z.object({
  description: z.string().describe("The line's description exactly as printed, trimmed, without any person's name."),
  style_no: z.string().describe("The garment's style number in capitals, WITHOUT any colour or size suffix. When both the decorator's own item code and the garment maker's style number are printed, use the garment maker's. \"\" if none is printed."),
  name: z.string().describe("A short product name for the garment (e.g. \"Men's Polo\"). If the catalog already has this style number, use that item's name exactly."),
  color: z.string().describe("The garment colour (e.g. Navy). If the catalog has this style in the same colour spelled another way, use the catalog's spelling. \"\" if none."),
  size: z.string().describe("The garment size for THIS entry, written S, M, L, XL, 2XL, 3XL and so on (LG is L, 2X is 2XL), or as the catalog writes it for this style. \"\" if the line has no size."),
  group: z.string().describe("When an invoice is split into sections for separate orders, designs or ship-tos, a short label for this line's section. \"\" when the document has one section."),
  qty: z.number().describe("Pieces on this entry. Packing slip: the quantity actually shipped. Invoice: the quantity billed. Handwritten corrections override the printed number."),
  qty_ordered: z.number().nullable().describe("Packing slips only: the quantity ordered, when it is shown and differs from qty. Otherwise null."),
  unit_cost: z.number().nullable().describe("Invoice: garment price per piece after line discounts, excluding decoration, set-up, tax and freight. Packing slip: null unless a price is printed."),
  line_total: z.number().nullable().describe("Extended total for the line as printed, or null."),
  item_id: z.string().describe("The id of the catalog item with this style number, colour and size, or \"\" if the catalog has none. Size must match exactly."),
  confidence: z.enum(["high", "medium", "low", "none"]).describe("How sure you are about style_no, colour and size for this line. 'none' when you could not read them."),
  note: z.string().describe("Anything the reviewer should know: a handwritten correction, a short shipment, a pack conversion, a style number you had to guess. Never a person's name. \"\" if nothing."),
});

const Extraction = z.object({
  document_type: z.enum(["invoice", "packing_slip", "other"]).describe("What this document actually is. A packing list / packing slip / delivery note lists what shipped; an invoice bills for it."),
  vendor: z.string().describe("The vendor / seller name as printed (the company that sent the goods, not the customer)."),
  invoice_no: z.string().describe("The invoice number, or \"\" if this is not an invoice or none is printed."),
  order_no: z.string().describe("The vendor's order / sales order / job number, or \"\" if none is printed."),
  date: z.string().describe("YYYY-MM-DD. Invoice: the invoice date. Packing slip: the ship date, else the date printed on it. \"\" if none."),
  subtotal: z.number().nullable(),
  total: z.number().nullable().describe("Grand total due as printed, or null (packing slips usually have none)."),
  lines: z.array(Line).describe("One entry per garment, colour and size, for each place it is printed. Do not include decoration, set-up, freight, shipping, tax, discounts, deposits or payment lines here."),
  add_on_charges: z.array(z.object({
    description: z.string().describe("The charge's description as printed."),
    kind: z.enum(["decoration", "setup"]).describe("decoration = a per-piece or per-job charge for putting a logo on garments: embroidery, screen printing, heat transfer, patches, logo charges. setup = one-time screen, set-up, art, digitizing, film, reorder or reset fees."),
    amount: z.number().describe("The EXTENDED total printed for the charge, not the per-piece rate."),
    group: z.string().describe("The section label (as in lines[].group) this charge belongs to, or \"\" if it applies to the whole document."),
  })).describe("Decoration and set-up charges billed as their own lines. They are not stock items."),
  other_charges: z.array(z.object({ description: z.string(), amount: z.number() })).describe("Freight, shipping, handling, tax and any other non-product amounts that are NOT decoration or set-up charges."),
  notes: z.string().describe("General remarks about the document (poor photo, multiple pages, handwriting, credit memo, etc.), or \"\". Never a person's name."),
});
type ExtractionT = z.infer<typeof Extraction>;

/** "" (and whitespace) back to null. */
const blankToNull = (s: string | null | undefined): string | null => (typeof s === "string" && s.trim() !== "" ? s.trim() : null);

type Item = { id: string; style_no: string; name: string; color: string | null; size: string | null };
type DocType = "invoice" | "packing_slip";

// One catalog entry per garment: the first of each style number, colour and size, whatever the capitals. The caller
// passes the newest program year first, so that year's name and spelling are the ones the model is shown.
const garmentKey = (i: Item): string => [i.style_no.trim().toUpperCase(), (i.color ?? "").trim().toLowerCase(), (i.size ?? "").trim().toLowerCase()].join("|");
function oncePerGarment(items: Item[]): Item[] {
  const seen = new Set<string>();
  const kept = items.filter((i) => { const k = garmentKey(i); if (seen.has(k)) return false; seen.add(k); return true; });
  return kept.sort((a, b) => garmentKey(a).localeCompare(garmentKey(b)));
}

function systemPrompt(items: Item[], docType: DocType): string {
  const catalog = items.map((i) => ({ id: i.id, style_no: i.style_no, name: i.name, color: i.color ?? "", size: i.size ?? "" }));
  const purpose = docType === "packing_slip"
    ? "This document was filed as a PACKING SLIP. It lists everything that shipped: employees' own orders and extra stock together. A person will say how much of each line goes into stock, so qty must be what physically shipped."
    : "This document was filed as an INVOICE. It adds no stock. Its garment prices and logo charges set what each item costs.";
  return [
    "You read apparel vendor documents (packing slips and invoices) for an internal inventory app and return structured data for a person to review before anything is recorded.",
    "The company runs a yearly employee apparel program: office and field wear such as polos, fleeces, jackets and rain gear, decorated with the company logo. Each garment style number, colour and size is one catalog item, known by the garment maker's style number.",
    purpose,
    "",
    "Rules:",
    "- Return every garment line, in the order printed. Skip nothing, invent nothing.",
    "- Set document_type to what the paper actually is, even if it was filed as something else.",
    "- People: these documents are often packed or listed per employee. Never return anyone's name, address or employee number, in any field. If the same garment, colour and size is printed more than once (once per person or per order), return each occurrence as its own entry; the app adds them up.",
    "- Handwriting: a handwritten number written beside, over or instead of a printed quantity is the real quantity: use it for qty, and put the printed number in qty_ordered and in note.",
    "- Size grids: some documents print one row per garment with a grid of size columns and the quantity under the size. Return one entry per size that has a quantity, with that size in `size`, the colour in `color`, and the same unit cost.",
    "- Quantities are individual pieces. If a line is priced per pack/case/dozen and the pack size is shown, convert to pieces and per-piece cost and explain in note. If the pack size is not shown, leave qty as printed and flag it in note.",
    "- unit_cost is the garment price per piece after line discounts, without decoration, set-up, tax or freight. Use the extended total divided by pieces when the printed unit price disagrees with the extension.",
    "- Decoration and set-up: embroidery, screen printing, logos, patches, heat transfers, digitizing, screen or set-up fees and reorder/reset fees are not products. Put them in add_on_charges with the printed extended total, never in lines. Do not spread or allocate them yourself; the app does that.",
    "- If an invoice is split into sections (separate orders, designs or ship-tos), label each line's and each charge's section in `group` so logo charges stay with their own garments. Otherwise leave group empty.",
    "- Freight, shipping, handling and tax go in other_charges.",
    "- Catalog: when a line's style number, colour and size are an item in the catalog, set item_id to its id and use the catalog's own style number, name, colour and size spelling. Vendor wording differs from ours (colour codes, '2X' for '2XL', 'LG' for 'L'); use judgement on colour spelling but never on the size. A garment that is not in the catalog is normal: leave item_id empty and fill in style_no, name, color and size from the paper.",
    "- Dates are YYYY-MM-DD.",
    "- Text fields with nothing to report are \"\" (empty), never made up.",
    "",
    "Catalog (JSON, one object per item):",
    JSON.stringify(catalog),
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function extract(admin: SupabaseClient, documentId: string, includeTest: boolean) {
  const { data: doc, error: docErr } = await admin.from("program_documents").select("id, vendor, doc_type, file_path, file_name, content_type, size_bytes, is_test").eq("id", documentId).maybeSingle();
  if (docErr) throw new HttpError(500, `Couldn't read the document: ${docErr.message}`);
  if (!doc || !!doc.is_test !== includeTest) throw new HttpError(404, "That document doesn't exist.");
  const docType: DocType = doc.doc_type === "invoice" ? "invoice" : "packing_slip";
  if ((doc.size_bytes ?? 0) > MAX_FILE_BYTES) throw new HttpError(413, "That file is over 20 MB. Re-scan at a lower resolution or split it.");

  const { data: blob, error: dlErr } = await admin.storage.from(BUCKET).download(doc.file_path);
  if (dlErr || !blob) throw new HttpError(500, `Couldn't download the file: ${dlErr?.message ?? "no data"}`);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length > MAX_FILE_BYTES) throw new HttpError(413, "That file is over 20 MB. Re-scan at a lower resolution or split it.");

  const mime = (doc.content_type || blob.type || "").toLowerCase();
  const name = (doc.file_name || "").toLowerCase();
  let media: Anthropic.ContentBlockParam;
  if (mime === "application/pdf" || name.endsWith(".pdf")) {
    media = { type: "document", source: { type: "base64", media_type: "application/pdf", data: bytesToBase64(bytes) }, title: doc.file_name || "Document" };
  } else if (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime)) {
    media = { type: "image", source: { type: "base64", media_type: mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif", data: bytesToBase64(bytes) } };
  } else if (mime === "image/heic" || mime === "image/heif" || name.endsWith(".heic")) {
    throw new HttpError(415, "HEIC photos can't be read yet. Take the photo again with the camera set to 'Most compatible', or save it as JPEG or PDF first.");
  } else {
    throw new HttpError(415, `Unsupported file type (${mime || "unknown"}). Use a PDF, JPEG or PNG.`);
  }

  const { data: rows, error: itErr } = await admin.from("program_items").select("id, style_no, name, color, size").eq("is_test", includeTest)
    .order("program_year", { ascending: false, nullsFirst: false }).order("id");
  if (itErr) throw new HttpError(500, `Couldn't load the Employee Apparel items: ${itErr.message}`);
  const items = oncePerGarment((rows ?? []) as Item[]);

  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY_APPAREL });
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "high", format: zodOutputFormat(Extraction) },
    system: systemPrompt(items, docType),
    messages: [{
      role: "user",
      content: [
        media,
        { type: "text", text: `Extract this ${docType === "packing_slip" ? "packing slip" : "invoice"}.` },
      ],
    }],
  });

  if (response.stop_reason === "refusal") throw new HttpError(422, "The document couldn't be processed. Try a clearer scan.");
  if (response.stop_reason === "max_tokens") throw new HttpError(422, "The document is too long to read in one go. Split it into smaller files.");
  const raw = response.parsed_output as ExtractionT | null;
  if (!raw) throw new HttpError(502, "Claude returned an unreadable answer. Try again.");

  // An item id counts only when it is really in the catalog the model was given.
  const itemIds = new Set(items.map((i) => i.id));
  const cleaned = raw.lines.map((l) => {
    const item_id = l.item_id && itemIds.has(l.item_id.trim()) ? l.item_id.trim() : null;
    return { ...l, style_no: blankToNull(l.style_no)?.toUpperCase() ?? null, name: blankToNull(l.name), color: blankToNull(l.color), size: blankToNull(l.size),
      group: blankToNull(l.group), note: blankToNull(l.note), item_id };
  });
  const charges = (raw.add_on_charges ?? []).map((c) => ({ ...c, group: blankToNull(c.group) }));
  const { summary, lines } = spreadCharges(cleaned, charges);

  return {
    doc_type: docType,
    header: { document_type: raw.document_type, vendor: raw.vendor, invoice_no: blankToNull(raw.invoice_no), order_no: blankToNull(raw.order_no), date: blankToNull(raw.date), subtotal: raw.subtotal, total: raw.total },
    lines,
    charges: summary,
    other_charges: raw.other_charges,
    notes: blankToNull(raw.notes),
    usage: { input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens, model: response.model },
  };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });

  try {
    if (origin && !ALLOWED_ORIGINS.has(origin)) throw new HttpError(403, "Origin not allowed.");
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) throw new HttpError(500, "Function is missing its SUPABASE_* environment variables.");
    if (!ANTHROPIC_API_KEY_APPAREL) throw new HttpError(500, "ANTHROPIC_API_KEY_APPAREL isn't set. Add it with: supabase secrets set ANTHROPIC_API_KEY_APPAREL=...");

    let body: Record<string, unknown>;
    try { body = (await req.json()) as Record<string, unknown>; } catch { throw new HttpError(400, "Body must be JSON."); }
    const documentId = typeof body?.document_id === "string" ? body.document_id.trim() : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentId)) throw new HttpError(400, "document_id must be a UUID.");
    const includeTest = body?.include_test === true;

    const caller = await requireCaller(req);
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, adminOpts);
    await requireActiveAdmin(admin, caller);

    return json(await extract(admin, documentId, includeTest), 200, origin);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, origin);
    if (e instanceof Anthropic.APIError) {
      console.error("program-extract Claude API error", e.status, e.message);
      return json({ error: `Claude API error (${e.status}): ${e.message}` }, 502, origin);
    }
    if (e instanceof Anthropic.AnthropicError) {
      // Not an HTTP error: the reply came back but didn't fit the expected shape.
      console.error("program-extract unreadable reply", e.message.slice(0, 500));
      return json({ error: "Claude's answer didn't come back in the expected form. Try again." }, 502, origin);
    }
    console.error("program-extract unexpected error", e);
    return json({ error: `Unexpected error (${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}). This is only shown to signed-in admins.` }, 500, origin);
  }
});
