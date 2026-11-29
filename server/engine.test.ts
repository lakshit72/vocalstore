import test from "node:test";
import assert from "node:assert/strict";
import { initialState, apply, parse, totals, localCommand } from "./engine.js";

test("usual milk, bread choice, correction, review and explicit confirmation", () => {
  const s = initialState();
  apply(s, parse("order my usual milk", s)!);
  assert.deepEqual(s.cart, [{ productId: "milk-amul", quantity: 2 }]);
  apply(s, parse("search for bread", s)!);
  assert.equal(s.options.length, 2);
  apply(s, parse("the second one", s)!);
  assert.equal(s.cart[1].productId, "bread-white");
  apply(s, parse("actually make the milk one litre", s)!);
  assert.equal(s.cart[0].quantity, 1);
  assert.equal(totals(s).total, 118);
  apply(s, parse("checkout", s)!);
  assert.equal(s.orders.length, 0);
  const reply = apply(s, parse("yes confirm", s)!);
  assert.match(reply, /No payment was taken/);
  assert.equal(s.orders.length, 1);
  assert.equal(s.cart.length, 0);
});
test("affirmation cannot order without a reviewed basket", () => {
  const s = initialState();
  apply(s, { action: "add", query: "milk" });
  apply(s, { action: "confirm" });
  assert.equal(s.orders.length, 0);
});
test("editing invalidates checkout and prevents stale confirmation", () => {
  const s = initialState();
  apply(s, { action: "add", query: "milk" });
  apply(s, { action: "checkout" });
  apply(s, { action: "update", query: "milk", quantity: 1 });
  apply(s, { action: "confirm" });
  assert.equal(s.orders.length, 0);
  assert.equal(s.pending, false);
});
test("duplicate confirmation never places a second order", () => {
  const s = initialState();
  apply(s, { action: "add", query: "milk" });
  apply(s, { action: "checkout" });
  apply(s, { action: "confirm" });
  apply(s, { action: "confirm" });
  assert.equal(s.orders.length, 1);
});
test("quantities must be whole packs within available stock", () => {
  const s = initialState();
  for (const quantity of [-1, 0, 1.5, 21]) apply(s, { action: "add", query: "rice", quantity });
  assert.equal(s.cart.length, 0);
  const intent = parse("add 1.5 rice", s);
  assert.equal(intent?.quantity, 1.5);
});
test("empty input, unrelated requests and negative confirmations cannot buy", () => {
  const s = initialState();
  for (const text of ["", "background noise", "yes but remove milk", "don't confirm"]) assert.notEqual(parse(text, s)?.action, "confirm");
});
test("product card name selects exact bread rather than reopening search", () => {
  const s = initialState();
  apply(s, parse("add one Harvest Gold Whole Wheat Bread", s)!);
  assert.deepEqual(s.cart, [{ productId: "bread-wheat", quantity: 1 }]);
});
test("explicit quantities override seed preferences", () => {
  const s = initialState();
  apply(s, parse("order one litre milk", s)!);
  assert.equal(s.cart[0].quantity, 1);
});
test("Hindi aliases and quantities work in the key-free parser", () => {
  const s = initialState();
  apply(s, parse("दो दूध", s)!);
  assert.equal(s.cart[0].quantity, 2);
});
test("clearing a basket invalidates pending order", () => {
  const s = initialState();
  apply(s, { action: "add", query: "rice" });
  apply(s, { action: "checkout" });
  localCommand(s, "clear basket");
  apply(s, { action: "confirm" });
  assert.equal(s.orders.length, 0);
});
test("free delivery threshold is computed from catalog prices", () => {
  const s = initialState();
  apply(s, { action: "add", query: "rice", quantity: 3 });
  assert.deepEqual(totals(s), { subtotal: 330, delivery: 0, total: 330 });
});
test("a completed purchase updates the usual milk quantity", () => {
  const s = initialState();
  apply(s, { action: "add", query: "milk", quantity: 1 });
  apply(s, { action: "checkout" });
  apply(s, { action: "confirm" });
  apply(s, { action: "add", query: "my usual milk" });
  assert.equal(s.cart[0].quantity, 1);
});
test("half-litre request is clarified rather than defaulting to two litres", () => {
  const s = initialState();
  const reply = apply(s, parse("order half litre milk", s)!);
  assert.equal(s.cart.length, 0);
  assert.match(reply, /quantity between/);
});
