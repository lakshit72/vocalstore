import test from "node:test";
import assert from "node:assert/strict";
import { SwiggyConnections, SwiggyRateLimit } from "./swiggy-connection.js";
import { commerceFailure } from "./swiggy.js";

// Exercise the actual MCP SDK handshake/transport against an in-memory HTTP peer.
function peer() {
  const methods: string[] = [];
  const auth: string[] = [];
  let rejectMethod = "";
  let retryAfter: string | undefined;
  const fetcher: typeof fetch = async (_input, init) => {
    if (init?.method === "GET") return new Response(null, { status: 405 });
    const rpc = JSON.parse(String(init?.body));
    methods.push(rpc.method);
    auth.push(new Headers(init?.headers).get("authorization") ?? "");
    if (rpc.method === rejectMethod) return new Response(null, { status: 429, headers: retryAfter ? { "Retry-After": retryAfter } : {} });
    if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
    const result = rpc.method === "initialize"
      ? { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "test", version: "1" } }
      : rpc.method === "tools/list"
        ? { tools: [{ name: "get_cart", inputSchema: { type: "object" } }, { name: "clear_cart", inputSchema: { type: "object" } }] }
        : { content: [], structuredContent: { items: [] } };
    return Response.json({ jsonrpc: "2.0", id: rpc.id, result });
  };
  return { fetcher, methods, auth, reject(method: string, after?: string) { rejectMethod = method; retryAfter = after; } };
}
const endpoint = "https://swiggy.test/im";
const read = ({ client }: Parameters<Parameters<SwiggyConnections["run"]>[3]>[0]) =>
  client.callTool({ name: "get_cart", arguments: {} });

test("account reset discards its cached connection and local cooldown without affecting other sessions", async () => {
  const p = peer(), pool = new SwiggyConnections(p.fetcher);
  try {
    await pool.run("other", endpoint, "other-token", read);
    await pool.run("a", endpoint, "old-token", read);
    p.reject("tools/call", "3600");
    await assert.rejects(pool.run("a", endpoint, "old-token", read), /rate limiting/);
    await pool.reset("a");
    p.reject("");
    await pool.run("a", endpoint, "new-token", read);
    assert.equal(p.auth.at(-1), "Bearer new-token");
    const handshakes = p.methods.filter(m => m === "initialize").length;
    await pool.run("other", endpoint, "other-token", read);
    assert.equal(p.methods.filter(m => m === "initialize").length, handshakes);
  } finally { await pool.close(); }
});

test("consecutive and concurrent shopping reads share one MCP handshake and tool discovery", async () => {
  const p = peer(), pool = new SwiggyConnections(p.fetcher);
  try {
    await Promise.all([pool.run("a", endpoint, "token", read), pool.run("a", endpoint, "token", read)]);
    await pool.run("a", endpoint, "token", read);
    assert.equal(p.methods.filter(m => m === "initialize").length, 1);
    assert.equal(p.methods.filter(m => m === "tools/list").length, 1);
    assert.equal(p.methods.filter(m => m === "tools/call").length, 3);
  } finally { await pool.close(); }
});

test("connections are isolated by user and rebuilt on credential rotation", async () => {
  const p = peer(), pool = new SwiggyConnections(p.fetcher);
  try {
    await pool.run("a", endpoint, "old", read);
    await pool.run("b", endpoint, "other", read);
    await pool.run("a", endpoint, "new", read);
    assert.equal(p.methods.filter(m => m === "initialize").length, 3);
    assert.equal(p.auth.at(-1), "Bearer new");
  } finally { await pool.close(); }
});

test("429 without Retry-After blocks further network calls and reports an unknown reset, with increasing cooldown", async () => {
  const p = peer();
  let now = 0;
  const pool = new SwiggyConnections(p.fetcher, () => now);
  p.reject("initialize");
  try {
    await assert.rejects(pool.run("a", endpoint, "token", read), e => {
      assert.ok(e instanceof SwiggyRateLimit);
      assert.match(commerceFailure(e, false).message, /did not supply a reset time.*60 seconds.*No cart change was sent/);
      return true;
    });
    await assert.rejects(pool.run("a", endpoint, "token", read), /60 seconds/);
    assert.deepEqual(p.methods, ["initialize"]);
    now = 60_001;
    await assert.rejects(pool.run("a", endpoint, "token", read), /120 seconds/);
    assert.deepEqual(p.methods, ["initialize", "initialize"]);
    now += 120_001;
    p.reject("");
    await pool.run("a", endpoint, "token", read);
  } finally { await pool.close(); }
});

test("Retry-After seconds and HTTP dates are honored before another handshake", async () => {
  for (const header of ["3600", "Mon, 30 Nov 2026 12:00:00 GMT"]) {
    const p = peer();
    let now = Date.parse("2026-11-30T11:00:00Z");
    const pool = new SwiggyConnections(p.fetcher, () => now);
    p.reject("notifications/initialized", header);
    try {
      await assert.rejects(pool.run("a", endpoint, "token", read), /supplied a retry delay.*3600 seconds/);
      const count = p.methods.length;
      now += 3_599_000;
      await assert.rejects(pool.run("a", endpoint, "token", read), /1 seconds/);
      assert.equal(p.methods.length, count);
      now += 1001;
      p.reject("");
      await pool.run("a", endpoint, "token", read);
    } finally { await pool.close(); }
  }
});

test("a rate-limited cart write is never automatically replayed", async () => {
  const p = peer(), pool = new SwiggyConnections(p.fetcher);
  try {
    await pool.run("a", endpoint, "token", read);
    p.reject("tools/call", "60");
    let mutations = 0;
    await assert.rejects(pool.run("a", endpoint, "token", async ({ client }) => {
      mutations++;
      return client.callTool({ name: "clear_cart", arguments: {} });
    }), e => {
      assert.ok(e instanceof SwiggyRateLimit);
      assert.match(commerceFailure(e, true).message, /wasn't verified/);
      return true;
    });
    assert.equal(mutations, 1);
    assert.equal(p.methods.filter(m => m === "tools/call").length, 2);
  } finally { await pool.close(); }
});
