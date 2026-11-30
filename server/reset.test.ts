import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { resetSession } from "./reset.js";
import { resetAppRequest } from "../shared/reset.js";
import { load, save, locked, type RecordData } from "./store.js";
import { initialState } from "./engine.js";
import { initialExperience } from "./conversation.js";
import { putSecret, getSecret, deleteSecret } from "./vault.js";
import { connected, finish } from "./swiggy.js";

const cleanup = async (sid: string) => {
  await deleteSecret(sid);
  await rm(path.join(process.env.DATA_DIR || "./data", `${sid}.json`), { force: true });
};
test("reset commands are explicit in English/Hindi and reject negations or basket-only commands", () => {
  for (const text of ["reset app", "Please reset my app.", "ऐप रीसेट करें।", "app reset कर दीजिए"]) assert.equal(resetAppRequest(text), true, text);
  for (const text of ["don't reset app", "reset my basket", "ऐप रीसेट मत करें", "connect Swiggy", "how do I reset app?"]) assert.equal(resetAppRequest(text), false, text);
});
test("full reset erases only this session's history, pending actions, cached replies and credentials", async () => {
  const sid = randomUUID(), other = randomUUID(), requestId = randomUUID();
  const env = { ...process.env }, originalFetch = globalThis.fetch;
  delete process.env.SWIGGY_ACCESS_TOKEN;
  globalThis.fetch = async () => { throw new Error("Reset must not call Swiggy or the LLM"); };
  const item = { id: "old-item", spinId: "old-spin", name: "Private old item", pack: "1 litre", price: 60, available: true, quantity: 2 };
  const address = { id: "old-address", label: "Private old address", address: "Private old details" };
  const data: RecordData = {
    state: { ...initialState(), cart: [{ productId: "milk", quantity: 2 }], messages: [{ id: "old", role: "user", text: "Private old chat" }] },
    requests: { old: { state: initialState(), reply: "Private old reply" } },
    experience: {
      ...initialExperience(), store: "swiggy", view: "cart", address, addresses: [address],
      cart: { items: [item], total: "₹120" }, products: [item], query: "old-query",
      pendingAddressAdd: { product: item, quantity: 2, replace: false },
      pendingReorder: { item, query: "milk" },
      orderHistory: [{ id: "private-order", store: "swiggy", simulated: true, createdAt: "2026-11-30", address, items: [item], total: "₹120" }],
    },
  };
  try {
    await save(sid, data); await save(other, data);
    for (const id of [sid, other]) await putSecret(id, {
      auth: { access_token: "old-token", refresh_token: "old-refresh", expiresAt: Date.now() + 100000 },
      pending: { state: "old-state", verifier: "old-verifier", createdAt: Date.now() },
    });
    const result = await locked(sid, () => resetSession(sid, "hi", requestId));
    assert.equal(result.effect, "reset");
    assert.equal(result.swiggyConnected, false);
    assert.equal(result.language, "hi");
    assert.equal(result.experience.view, "catalog");
    assert.deepEqual(result.state.cart, []);
    assert.doesNotMatch(JSON.stringify(await load(sid)), /Private old|old-query|private-order|old-item/);
    assert.deepEqual(await getSecret(sid), { useOAuth: true });
    assert.equal(await connected(sid), false);
    assert.equal(await connected(other), true);
    assert.deepEqual(await load(other), data);
    await assert.rejects(finish(sid, "old-state", "old-code"), /login expired/);
    // A transport retry of this same reset must not erase subsequent shopping.
    const next = await load(sid);
    next.experience!.query = "new milk search";
    await save(sid, next);
    const repeated = await locked(sid, () => resetSession(sid, "hi", requestId));
    assert.equal(repeated.effect, "reset");
    assert.equal((await load(sid)).experience!.query, "new milk search");
  } finally {
    globalThis.fetch = originalFetch; process.env = env;
    await cleanup(sid); await cleanup(other);
  }
});
test("reset opts this session out of a shared development token and permits a new OAuth account", async () => {
  const sid = randomUUID(), env = { ...process.env }, originalFetch = globalThis.fetch;
  process.env.SWIGGY_ACCESS_TOKEN = "server-development-token";
  try {
    assert.equal(await connected(sid), true);
    await locked(sid, () => resetSession(sid));
    assert.equal(await connected(sid), false);
    await putSecret(sid, { useOAuth: true, pending: {
      state: "new-state", verifier: "new-verifier", clientId: "test-client",
      redirect: "http://localhost/callback", createdAt: Date.now(),
    } });
    globalThis.fetch = async () => Response.json({ access_token: "new-account-token", expires_in: 3600 });
    await locked(sid, () => finish(sid, "new-state", "new-code"));
    assert.equal(await connected(sid), true);
    const secret = await getSecret<any>(sid);
    assert.equal(secret.auth.access_token, "new-account-token");
    assert.equal(secret.useOAuth, true);
    assert.equal(secret.pending, undefined);
  } finally { process.env = env; globalThis.fetch = originalFetch; await cleanup(sid); }
});
