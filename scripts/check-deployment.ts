// Starts an isolated backend with temporary local storage and no provider keys.
// Optional: PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs npx tsx scripts/check-deployment.ts
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.join(tmpdir(), "opencode");
await mkdir(root, { recursive: true });
const directory = await mkdtemp(path.join(root, "vocal-deployment-"));
const socket = createServer();
socket.listen(0, "127.0.0.1");
await once(socket, "listening");
const port = (socket.address() as { port: number }).port;
await new Promise<void>(resolve => socket.close(() => resolve()));
const base = `http://127.0.0.1:${port}`;
let child: ChildProcess | undefined;
async function start() {
  child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: { ...process.env, PORT: String(port), DATA_DIR: directory, NODE_ENV: "production",
      STORAGE_BACKEND: "file", LLM_PROVIDER: "demo", LLM_API_KEY: "", SWIGGY_ACCESS_TOKEN: "",
      CREDENTIALS_KEY: "", PUBLIC_ORIGIN: "https://vocal-test.netlify.app" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise<void>((resolve, reject) => {
    child!.once("error", reject);
    child!.once("exit", code => reject(new Error(`Test backend exited during startup (${code})`)));
    child!.stdout!.on("data", chunk => { if (String(chunk).includes("API ready")) resolve(); });
    child!.stderr!.on("data", chunk => process.stderr.write(chunk));
  });
}
async function stop() {
  if (child && child.exitCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  }
}
let cookie = "";
const headers = () => ({ "Content-Type": "application/json", Origin: "https://vocal-test.netlify.app", Cookie: cookie });
async function completed(pollUrl: string) {
  for (let n = 0; n < 100; n++) {
    const response = await fetch(`${base}${pollUrl}`, { headers: headers() });
    const data = await response.json();
    if (response.status !== 202) { assert.equal(response.status, 200, data.error); return data; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error("Local test turn did not finish.");
}
try {
  await start();
  const initial = await fetch(`${base}/api/state`);
  assert.equal(initial.status, 200);
  assert.match(initial.headers.get("set-cookie")!, /HttpOnly.*Secure/);
  cookie = initial.headers.get("set-cookie")!.split(";")[0];
  const id = randomUUID(), body = JSON.stringify({ text: "Please add product number 2 to my cart.", requestId: id });
  const responses = await Promise.all([1, 2].map(() => fetch(`${base}/api/turn?async=1`, { method: "POST", headers: headers(), body })));
  assert.ok(responses.every(r => r.status === 202));
  const result = await completed((await responses[0].json()).pollUrl);
  assert.equal(result.state.cart.length, 1);
  assert.equal(result.state.cart[0].quantity, 1);
  const denied = await fetch(`${base}/api/turn?async=1`, { method: "POST", headers: { ...headers(), Origin: "https://unrelated.example" }, body });
  assert.equal(denied.status, 403);
  const other = await fetch(`${base}/api/turn/${id}`);
  assert.equal(other.status, 404);
  await stop();
  await start();
  const recovered = await completed(`/api/turn/${id}`);
  assert.deepEqual(recovered.state.cart, result.state.cart);
  const interruptedId = randomUUID();
  const file = path.join(directory, `${cookie.split("=")[1]}.json`);
  const saved = JSON.parse(await readFile(file, "utf8"));
  saved.pendingRequests = [interruptedId];
  await writeFile(file, JSON.stringify(saved));
  const interrupted = await fetch(`${base}/api/turn/${interruptedId}`, { headers: headers() });
  assert.equal(interrupted.status, 409);
  assert.match((await interrupted.json()).error, /has not been replayed/);
  const cachedId = randomUUID();
  const cached = await fetch(`${base}/api/turn?async=1`, {
    method: "POST", headers: headers(), body: JSON.stringify({ requestId: cachedId, text: "help" }),
  });
  await completed((await cached.json()).pollUrl);
  const reset = await fetch(`${base}/api/turn?async=1`, {
    method: "POST", headers: headers(), body: JSON.stringify({ requestId: randomUUID(), text: "reset app" }),
  });
  assert.equal((await completed((await reset.json()).pollUrl)).effect, "reset");
  assert.equal((await fetch(`${base}/api/turn/${cachedId}`, { headers: headers() })).status, 404,
    "Full reset must also erase cached asynchronous replies");
  if (process.env.PLAYWRIGHT_MODULE) {
    const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.addCookies([{ name: "vocal_session", value: cookie.split("=")[1], domain: "127.0.0.1", path: "/", httpOnly: true }]);
      await context.addInitScript(() => localStorage.setItem("vocal-simple-preferences",
        JSON.stringify({ version: 2, autoSend: true, muted: true, language: "auto" })));
      const page = await context.newPage();
      let posts = 0;
      page.on("request", (r: any) => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/turn") posts++; });
      await page.goto(base, { waitUntil: "networkidle" });
      const done = page.waitForResponse((r: any) => /^\/api\/turn\/[a-f0-9-]+$/.test(new URL(r.url()).pathname) && r.status() === 200);
      await page.locator("#dictation").fill("Please add product number 2 to my cart.");
      const added = await (await done).json();
      assert.equal(added.state.cart[0].quantity, 1);
      assert.equal(posts, 1);
      await page.locator("#dictation").fill("show my basket");
      await page.locator("#dictation").press("Enter");
      await page.locator(".cart-lines").waitFor();
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(posts, 2);
      await page.locator(".cart-lines").waitFor();
      console.log("Actual built frontend + backend: mobile dictation, async polling, basket and reload passed.");
    } finally { await browser.close(); }
  }
  console.log("HTTP deployment smoke: proxy origin, secure session cookie, duplicate job, durable result after restart, interrupted-write protection and async reset passed.");
} finally {
  await stop();
  await rm(directory, { recursive: true, force: true });
}
