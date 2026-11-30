import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { load, save, type RecordData } from "./store.js";
import { initialState } from "./engine.js";
import { initialExperience } from "./conversation.js";
import { putSecret, getSecret, deleteSecret } from "./vault.js";
import { runRecordedTurn, getTurnJob, InterruptedTurn } from "./turn-jobs.js";
import { english } from "../shared/labels.js";

async function hosted(task: (rows: Map<string, unknown>) => Promise<void>) {
  const env = { ...process.env }, originalFetch = globalThis.fetch;
  process.env.STORAGE_BACKEND = "supabase";
  process.env.SUPABASE_URL = "https://test-project.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "server-only-test-key";
  process.env.CREDENTIALS_KEY = randomBytes(32).toString("hex");
  const rows = new Map<string, unknown>();
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/vocal_store_data");
    assert.equal(new Headers(options?.headers).get("apikey"), "server-only-test-key");
    if (options?.method === "POST") {
      const body = JSON.parse(options.body as string);
      rows.set(`${body.namespace}:${body.id}`, structuredClone(body.value));
      return new Response(null, { status: 204 });
    }
    const key = `${url.searchParams.get("namespace")!.slice(3)}:${url.searchParams.get("id")!.slice(3)}`;
    if (options?.method === "DELETE") { rows.delete(key); return new Response(null, { status: 204 }); }
    return Response.json(rows.has(key) ? [{ value: rows.get(key) }] : []);
  };
  try { await task(rows); } finally { process.env = env; globalThis.fetch = originalFetch; }
}

test("hosted sessions persist separately and credentials are encrypted with a stable deployment key", async () => {
  await hosted(async rows => {
    const sid = randomUUID(), other = randomUUID();
    const record: RecordData = { state: initialState(), requests: {}, experience: { ...initialExperience(), query: "saved milk" } };
    await save(sid, record);
    assert.equal((await load(sid)).experience?.query, "saved milk");
    assert.equal((await load(other)).experience, undefined);
    await putSecret(sid, { auth: { access_token: "private-token", refresh_token: "private-refresh" } });
    const encrypted = JSON.stringify(rows.get(`credentials:${sid}`));
    assert.doesNotMatch(encrypted, /private-token|private-refresh|access_token/);
    assert.deepEqual(await getSecret(sid), { auth: { access_token: "private-token", refresh_token: "private-refresh" } });
    assert.equal(await getSecret(other), null);
    const key = process.env.CREDENTIALS_KEY!;
    process.env.CREDENTIALS_KEY = randomBytes(32).toString("hex");
    await assert.rejects(getSecret(sid), /couldn't be read/);
    process.env.CREDENTIALS_KEY = key;
    assert.ok(await getSecret(sid));
    await deleteSecret(sid);
    assert.equal(await getSecret(sid), null);
    assert.equal((await load(sid)).experience?.query, "saved milk");
  });
});
test("hosted storage fails instead of silently losing data when key/database setup is missing", async () => {
  await hosted(async () => {
    delete process.env.CREDENTIALS_KEY;
    await assert.rejects(putSecret(randomUUID(), { token: "private" }), /persistent CREDENTIALS_KEY/);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await assert.rejects(load(randomUUID()), /SUPABASE_SERVICE_ROLE_KEY/);
  });
});
test("concurrent duplicate requests execute once and persist a recoverable completed result", async () => {
  await hosted(async rows => {
    const sid = randomUUID(), requestId = randomUUID();
    let actions = 0;
    const action = async (_sid: string, record: RecordData) => {
      actions++;
      assert.deepEqual((rows.get(`sessions:${sid}`) as RecordData).pendingRequests, [requestId]);
      record.experience = initialExperience();
      record.state.cart = [{ productId: "milk-amul", quantity: 1 }];
      return { state: record.state, experience: record.experience, reply: "Added once", language: "en", labels: english, swiggyConnected: false };
    };
    const input = { requestId, text: "add milk" };
    const [a, b] = await Promise.all([runRecordedTurn(sid, input, action), runRecordedTurn(sid, input, action)]);
    assert.equal(actions, 1);
    assert.deepEqual(a, b);
    assert.deepEqual((await load(sid)).pendingRequests, []);
    const recovered = await getTurnJob(sid, requestId);
    assert.equal(recovered?.status, "done");
    assert.equal(await getTurnJob(randomUUID(), requestId), null, "A different browser cannot read this result");
    a.reply = "changed in memory";
    assert.equal((await load(sid)).turns?.[requestId].reply, "Added once");
  });
});
test("a restart/interruption after a possible mutation never replays that request ID", async () => {
  await hosted(async () => {
    const sid = randomUUID(), input = { requestId: randomUUID(), text: "add product 2" };
    let writes = 0;
    const interrupted = async (): Promise<never> => { writes++; throw new Error("Simulated process interruption"); };
    await assert.rejects(runRecordedTurn(sid, input, interrupted), /interruption/);
    await assert.rejects(runRecordedTurn(sid, input, interrupted), InterruptedTurn);
    assert.equal(writes, 1);
    const recovered = await getTurnJob(sid, input.requestId);
    assert.equal(recovered?.status, "failed");
    assert.match(recovered?.status === "failed" ? recovered.error : "", /has not been replayed/);
  });
});
