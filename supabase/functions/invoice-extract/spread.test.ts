import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as spread from "./spread.ts";
import { aliasKey, baseSku, normDesign, normSize, normVendor, round2, spreadCharges, type Charge } from "./spread.ts";

// A made-up invoice: 20 tees at 10.40 and 30 hoodies at 21.15; logos 120.00 + 155.00; set-up 30.00. Total 1,147.50.
const charges: Charge[] = [
  { description: "1C front logo", kind: "decoration", amount: 120 },
  { description: "2C back logo", kind: "decoration", amount: 155 },
  { description: "Screen Set Up for Reorder", kind: "setup", amount: 30 },
];
const r = spreadCharges([{ qty: 20, unit_cost: 10.4 }, { qty: 30, unit_cost: 21.15 }], charges);
assert.equal(r.summary.decoration_total, 275);
assert.equal(r.summary.setup_total, 30);
assert.equal(r.summary.units, 50);
assert.equal(r.summary.grouped, false);
assert.equal(r.lines[0].decoration_per_unit, 5.5);
assert.equal(r.lines[0].base_unit_cost, 10.4);
assert.equal(r.lines[0].unit_cost, 15.9);    // set-up is not in item cost
assert.equal(r.lines[1].unit_cost, 26.65);
assert.equal(round2(20 * 15.9 + 30 * 26.65 + 30), 1147.5);

// A grouped invoice: logo charges stay with their own order's pieces.
const g = spreadCharges(
  [{ qty: 10, unit_cost: 10, group: "A" }, { qty: 20, unit_cost: 20, group: "B" }, { qty: 5, unit_cost: 5, group: "B" }],
  [{ description: "Logo A", kind: "decoration", amount: 30, group: "A" }, { description: "Logo B", kind: "decoration", amount: 50, group: "b" }, { description: "Fold", kind: "decoration", amount: 35 }],
);
assert.equal(g.summary.grouped, true);
assert.deepEqual(g.lines.map((l) => l.decoration_per_unit), [4, 3, 3]);   // A: 3 + 1; B: 2 + 1 (the ungrouped 35 goes on all 35 pieces)
assert.deepEqual(g.lines.map((l) => l.unit_cost), [14, 23, 8]);
// A charge naming a section that has no pieces falls back to every piece.
const f = spreadCharges([{ qty: 4, unit_cost: 1, group: "A" }], [{ description: "x", kind: "decoration", amount: 8, group: "Z" }]);
assert.equal(f.lines[0].unit_cost, 3);
assert.equal(f.summary.grouped, false);

// Nothing to spread, no pieces, missing prices, packing slips.
assert.equal(spreadCharges([{ qty: 5, unit_cost: 10 }], []).lines[0].unit_cost, 10);
assert.equal(spreadCharges([{ qty: 0, unit_cost: 10 }], [{ description: "x", kind: "decoration", amount: 20 }]).summary.unassigned, 20);
assert.equal(spreadCharges([{ qty: 2, unit_cost: null }], [{ description: "x", kind: "decoration", amount: 20 }]).lines[0].unit_cost, null);
assert.equal(spreadCharges([{ qty: 3, unit_cost: null }], [{ description: "Set-up", kind: "setup", amount: 20 }]).summary.setup_total, 20);
// Rounding to the cent: 10.35 + 375/40 = 19.725 -> 19.73
assert.equal(spreadCharges([{ qty: 40, unit_cost: 10.35 }], [{ description: "x", kind: "decoration", amount: 375 }]).lines[0].unit_cost, 19.73);

// Sizes
for (const [a, b] of [["LG", "L"], ["Large", "l"], ["4X", "4XL"], ["XXL", "2X"], ["x-large", "XL"], ["Youth M", "YM"], ["OSFA", "OS"]]) assert.equal(normSize(a), normSize(b), `${a} vs ${b}`);
assert.notEqual(normSize("M"), normSize("Youth M"));
assert.notEqual(normSize("3X"), normSize("4X"));
assert.equal(normSize(null), "");

// Designs
assert.equal(normDesign("18054 Rexius Sprout 2021"), "18054");
assert.equal(normDesign("Design 18054"), "18054");
assert.equal(normDesign("Fleet Services"), "fleet services");

// Part numbers with the size on the end
assert.equal(baseSku("2400_4X", "4X"), "2400");
assert.equal(baseSku("PC90H_4X", "4XL"), "pc90h");
assert.equal(baseSku("2400-LG", "L"), "2400");
assert.equal(baseSku("2400", "M"), "2400");
assert.equal(baseSku("PC90H", "S"), "pc90h");        // "PC90H" must not lose its "H"
assert.equal(baseSku("ABC-123", "M"), "abc-123");    // a suffix that isn't the size stays
assert.equal(baseSku("2400_4X", null), "2400_4x");

// The packing slip (2400_4X, size 4X) and the invoice (2400, size 4XL) agree.
const k = (sku: string, size: string) => aliasKey(sku, "Gildan LS tee", "Safety Green", size, "18054 Rexius Sprout 2021");
assert.equal(k("2400_4X", "4X"), k("2400", "4XL"));
assert.equal(k("2400", "4XL"), "2400 | safety green | 4xl | 18054");
// Different size, colour or design never share a match.
assert.notEqual(k("2400", "M"), k("2400", "L"));
assert.notEqual(aliasKey("2400", "x", "Safety Green", "M", "18054"), aliasKey("2400", "x", "Safety Orange", "M", "18054"));
assert.notEqual(aliasKey("2400", "x", "Safety Green", "M", "18054"), aliasKey("2400", "x", "Safety Green", "M", "Fleet Services"));
assert.equal(aliasKey(null, "Hi-Vis Vest", null, null, null), "hi-vis vest");
assert.equal(aliasKey(null, null, "Green", "M", null), "");
// Vendors
assert.equal(normVendor("Sample Screen Printing, Inc."), "sample screen printing");
assert.equal(normVendor("SAMPLE SCREEN PRINTING INC"), "sample screen printing");
assert.equal(normVendor("Sample  Screen Printing"), "sample screen printing");
assert.equal(normVendor("Smith & Sons Co., LLC"), "smith and sons");
assert.equal(normVendor("Riverbend Company Store Inc."), "riverbend company store");
assert.equal(normVendor(""), "");

// The page's copy (index.html) gives the same answers as this file. The page shows a line as a Known match by these
// keys and saves new matches with them, and this function looks them up the same way, so the two must never drift.
// apparel.norm_vendor is the third copy of normVendor; testing/sql/run.test.mjs compares that one with this file.
const pageHtml = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
const MARK = "// Matching keys. Same rules as supabase/functions/invoice-extract/spread.ts";
const from = pageHtml.indexOf(MARK);
assert.ok(from >= 0, `index.html no longer has the line "${MARK}". Put it back above the page's copy of the matching keys.`);
const keyEnd = /\nfunction aliasKey\([^)]*\) \{[\s\S]*?\n\}\n/.exec(pageHtml.slice(from));
assert.ok(keyEnd, "Couldn't find the end of aliasKey in the page's copy of the matching keys (index.html).");
const pageCopy = pageHtml.slice(from, from + keyEnd.index + keyEnd[0].length);
const NAMES = ["normKey", "normVendor", "normSize", "normDesign", "baseSku", "aliasKey"] as const;
const page = runInNewContext(`${pageCopy}\n({ SIZE_WORDS, ${NAMES.join(", ")} })`);
for (const n of NAMES) assert.equal(typeof page[n], "function", `index.html's copy has no ${n}`);
// The size table, word for word.
const sizeWords = (src: string, where: string) => {
  const m = /const SIZE_WORDS[^=]*=\s*(\{[\s\S]*?\});/.exec(src);
  assert.ok(m, `Couldn't find SIZE_WORDS in ${where}`);
  return { ...runInNewContext(`(${m[1]})`) };   // copied out of the sandbox, so the two compare as plain objects
};
const fileWords = sizeWords(readFileSync(new URL("./spread.ts", import.meta.url), "utf8"), "spread.ts");
assert.deepEqual({ ...page.SIZE_WORDS }, fileWords, "The size table (SIZE_WORDS) differs between spread.ts and index.html");
// The same patterns in each function, so a changed rule is caught even where the sample inputs below don't show it.
const patterns = (fn: Function) => fn.toString().match(/\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n[])+\/[dgimsuy]*/g) ?? [];
for (const n of NAMES) assert.deepEqual(patterns(page[n]), patterns((spread as any)[n]), `The patterns in ${n} differ between spread.ts and index.html`);
assert.ok(patterns(spread.baseSku).some((r) => r.includes("[\\s_\\-/.]")), "The pattern check didn't find baseSku's pattern");
// Then the same inputs through both copies. Both are only ever given text or nothing.
const blank = [null, undefined, "", "   "];
const vendors = [...blank, "Sample Screen Printing, Inc.", "SAMPLE SCREEN PRINTING INC", "Sample  Screen Printing", "Smith & Sons Co., LLC",
  "Riverbend Company Store Inc.", "Acme Corp.", "Acme Corporation", "Acme Ltd", "Acme Limited", "Acme Incorporated", "Acme Co Inc LLC",
  "Test Vendor Co.", "A.B.C. Uniforms", "O'Neil & Co", "Inc", "Company", "Co-op Supply", "Ünïcode Wear", "acme\tworks\nllc"];
for (const e of ["inc", "incorporated", "llc", "ltd", "limited", "co", "corp", "corporation", "company"]) vendors.push(`Acme ${e}`, `Acme, ${e.toUpperCase()}.`, `Acme ${e} ${e}`);
const sizes = [...blank, ...Object.keys(fileWords), ...Object.keys(fileWords).map((s) => s.toUpperCase()),
  ...Object.keys(fileWords).flatMap((s) => [`Youth ${s}`, `Y${s.toUpperCase()}`, `yth-${s}`]),
  "x-large", "X.L.", "2 X", "XX-Large", "One Size", "One Size Fits All", "Youth", "Y", "YXS", "10", "32x30", "4T", "Tall L", "LT", "M/L", "S-M"];
const designs = [...blank, "18054 Rexius Sprout 2021", "Design 18054", "Fleet Services", "Logo 12", "#00123 Front", "Front 99 / Back 1234"];
const skus = [...blank, "2400_4X", "2400", "PC90H_4X", "PC90H", "2400-LG", "ABC-123", "2400 / XL", "8000.S", "  K540  ", "CSV406-YM",
  "G500_2XL", "SP12-OS", "J317_XXL", "1717_L/XL", "S"];
const descriptions = [...blank, "Gildan LS tee", "Hi-Vis Vest", "  Safety   Green  Hoodie ", "BEANIE"];
const colors = [...blank, "Safety Green", "SAFETY  GREEN", "Safety Orange"];
const differ: string[] = [];
const same = (name: (typeof NAMES)[number], args: unknown[]) => {
  const a = (spread as any)[name](...args), b = page[name](...args);
  if (a !== b) differ.push(`${name}(${args.map((x) => JSON.stringify(x)).join(", ")}): spread.ts gives ${JSON.stringify(a)}, index.html gives ${JSON.stringify(b)}`);
};
for (const s of [...vendors, ...sizes, ...designs, ...skus, ...descriptions, ...colors]) for (const n of ["normKey", "normVendor", "normSize", "normDesign"] as const) same(n, [s]);
for (const sku of skus) for (const size of sizes) same("baseSku", [sku, size]);
for (const sku of skus) for (const size of sizes) for (const d of descriptions) same("aliasKey", [sku, d, colors[4], size, designs[4]]);
for (const sku of skus) for (const c of colors) for (const g of designs) same("aliasKey", [sku, descriptions[5], c, "4X", g]);
assert.equal(differ.length, 0, `The page's copy of the matching keys (index.html) no longer matches spread.ts. Make them identical again:\n${differ.slice(0, 10).join("\n")}${differ.length > 10 ? `\n... and ${differ.length - 10} more` : ""}`);

console.log("spread tests passed");
