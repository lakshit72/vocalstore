import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "../src/api.js";
import { netlifyRedirects } from "../scripts/netlify-build.js";

test("the frontend starts one turn and polls its same-origin result rather than resending the mutation", async () => {
  const originalFetch = globalThis.fetch, id = randomUUID();
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options!.method!, body: options?.body });
    if (calls.length < 3) return Response.json({ status: "pending", pollUrl: `/api/turn/${id}` }, { status: 202 });
    return Response.json({ reply: "Added once" });
  };
  try {
    assert.deepEqual(await request("/api/turn", { requestId: id, text: "add product 2" }), { reply: "Added once" });
    assert.deepEqual(calls.map(c => [c.url, c.method]), [
      ["/api/turn?async=1", "POST"], [`/api/turn/${id}`, "GET"], [`/api/turn/${id}`, "GET"],
    ]);
    assert.equal(calls[1].body, undefined);
  } finally { globalThis.fetch = originalFetch; }
});
test("transport failures do not replay POSTs; status URLs cannot redirect polling to another server or request", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw new Error("Connection lost"); };
    await assert.rejects(request("/api/turn", { requestId: randomUUID(), text: "add milk" }), /check the same request/);
    assert.equal(calls, 1);
    for (const pollUrl of ["https://other.example/collect", `/api/turn/${randomUUID()}`]) {
      globalThis.fetch = async () => Response.json({ pollUrl }, { status: 202 });
      await assert.rejects(request("/api/turn", { requestId: randomUUID(), text: "add milk" }), /invalid request-status URL|different request ID/);
    }
  } finally { globalThis.fetch = originalFetch; }
});
test("cold-start read errors can recover without creating a shopping request", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options?.method, "GET"); calls++;
    return calls === 1 ? new Response("Backend waking", { status: 504 }) : Response.json({ state: "ready" });
  };
  try { assert.deepEqual(await request("/api/state"), { state: "ready" }); assert.equal(calls, 2); }
  finally { globalThis.fetch = originalFetch; }
});
test("Netlify routes APIs to the configured backend before the SPA fallback and rejects invalid origins", () => {
  assert.equal(netlifyRedirects("https://vocal-test.onrender.com"),
    "/api/*  https://vocal-test.onrender.com/api/:splat  200!\n/*  /index.html  200\n");
  for (const url of [undefined, "http://api.example", "https://api.example/api", "https://key@api.example", "https://api.example/?key=secret"]) {
    assert.throws(() => netlifyRedirects(url));
  }
});
