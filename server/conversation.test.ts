import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { initialState } from "./engine.js";
import { initialExperience, turn } from "./conversation.js";
import { cleanResponse, normalize } from "./language.js";
import type { RecordData } from "./store.js";

const record = (): RecordData => ({ state: initialState(), requests: {}, experience: initialExperience() });
test("voice-only page navigation selects from the currently displayed page", async () => {
  const r = record(); const sid = randomUUID();
  await turn(sid, r, "next", true);
  assert.equal(r.experience!.page, 1);
  await turn(sid, r, "option 1", true);
  assert.equal(r.state.cart[0].productId, "bread-white");
  await turn(sid, r, "show my basket", true);
  assert.equal(r.experience!.view, "cart");
  await turn(sid, r, "go back", true);
  assert.equal(r.experience!.view, "catalog");
});
test("a multi-item list resumes after choosing an ambiguous first product", async () => {
  const r = record(); const sid = randomUUID();
  await turn(sid, r, "order bread and milk", true);
  assert.equal(r.state.queue.length, 1);
  await turn(sid, r, "option 2", true);
  assert.deepEqual(r.state.cart, [{ productId: "bread-white", quantity: 1 }, { productId: "milk-amul", quantity: 2 }]);
});
test("quantity edits are not confused with a product option number", async () => {
  const r = record(); const sid = randomUUID();
  await turn(sid, r, "order milk", true);
  await turn(sid, r, "change milk to 1", true);
  assert.equal(r.state.cart[0].quantity, 1);
});
test("voice settings and low-vision controls have explicit effects", async () => {
  const r = record(); const sid = randomUUID();
  await turn(sid, r, "open settings", true);
  assert.equal(r.experience!.view, "settings");
  assert.equal((await turn(sid, r, "larger text", true)).effect, "larger");
  assert.equal((await turn(sid, r, "high contrast", true)).effect, "contrast");
  assert.equal((await turn(sid, r, "speak slower", true)).effect, "slower");
});
test("Hindi navigation and quantity correction preserve intent", async () => {
  assert.deepEqual(await normalize("मेरी टोकरी दिखाओ", "en"), { english: "show my basket", language: "hi" });
  assert.deepEqual(await normalize("दूध एक लीटर कर दो", "hi"), { english: "change milk to 1", language: "hi" });
  assert.deepEqual(await normalize("दूसरा वाला", "hi"), { english: "option 2", language: "hi" });
  assert.deepEqual(await normalize("speak Tamil", "hi"), { english: "change language", language: "ta" });
});
test("output boundary removes technical identifiers and floating-point noise", () => {
  assert.equal(cleanResponse("Milk costs 58.00000000000001 rupees. sku_123456789"), "Milk costs 58 rupees.");
  assert.equal(cleanResponse("Total 137.50 rupees, 2 packs."), "Total 137.50 rupees, 2 packs.");
});
test("voice controls can reverse accessibility settings", async () => {
  const r = record(); const sid = randomUUID();
  assert.equal((await turn(sid, r, "smaller text", true)).effect, "smaller");
  assert.equal((await turn(sid, r, "normal contrast", true)).effect, "normalContrast");
  assert.equal((await turn(sid, r, "normal speed", true)).effect, "normalSpeed");
  assert.equal((await turn(sid, r, "disable auto send", true)).effect, "autoSendOff");
});
