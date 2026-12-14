const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { search, filesFor, stale, ready, markdown } = require("./public/ticket-tools.js");
global.window = global;
require("./public/shop.js");
require("./public/lab-runs.js");
const [blocked, fixed] = labRuns;
const t = {
  id: "FP-18",
  title: "Check coupons",
  description: "Test the amount",
  notes: "Before tax",
  pins: [],
  run: fixed,
};
test("search returns matching lines from files, with correct source locations", () => {
  const rows = search(shop, "apply_discount");
  assert.equal(rows.find((r) => r.text.startsWith("def")).n, 6);
  assert.equal(rows.filter((r) => r.path === "cart.py").length, 2);
  assert.deepEqual(search(shop, "___missing"), []);
});
test("discarded edits do not change source", () => {
  assert.equal(filesFor(shop, blocked)["pricing.py"], shop["pricing.py"]);
  assert.match(filesFor(shop, fixed)["pricing.py"], /total \* \(100 - percent\)/);
  assert.ok(filesFor(shop, fixed)["tests/test_coupon_bug.py"]);
});
test("handoff requires verification and current references", () => {
  assert.equal(ready({ ...t, run: blocked }, shop), false);
  const p = { path: "pricing.py", n: 10, text: shop["pricing.py"].split("\n")[9] };
  const pending = { ...t, pins: [p] };
  assert.equal(stale(p, filesFor(shop, fixed)), true);
  assert.equal(ready(pending, shop), false);
  assert.equal(ready(t, shop), true);
  assert.match(markdown(t), /8 of 8/);
  assert.match(markdown(t), /Before tax/);
  assert.throws(() => filesFor({ ...shop, "pricing.py": "new unrelated data" }, fixed));
});
