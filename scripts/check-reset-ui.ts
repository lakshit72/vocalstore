// Uses disposable sessions against the local dev server; never calls live commerce.
// PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs npx tsx scripts/check-reset-ui.ts
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { initialExperience } from "../server/conversation.js";
import { initialState } from "../server/engine.js";
import { load, save } from "../server/store.js";
import { putSecret, getSecret, deleteSecret } from "../server/vault.js";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
try {
  for (const mobile of [false, true]) {
    const sid = randomUUID();
    const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    try {
      await save(sid, {
        state: { ...initialState(), messages: [{ id: "old", role: "user", text: "Old private conversation" }] },
        requests: {}, experience: {
          ...initialExperience(), store: "swiggy", view: "settings",
          address: { id: "old-home", label: "Old Home", address: "Old private address" },
          query: "old-query",
          cart: { items: [{ id: "milk", spinId: "spin", name: "Old Milk", pack: "1 litre", price: 60, available: true, quantity: 2 }], total: "₹120" },
        },
      });
      await putSecret(sid, { auth: { access_token: "test-reset-token", expiresAt: Date.now() + 100000 } });
      await context.addCookies([{ name: "vocal_session", value: sid, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
      await context.addInitScript(() => {
        if (!localStorage.getItem("vocal-simple-preferences")) localStorage.setItem("vocal-simple-preferences", JSON.stringify({
          version: 2, muted: true, large: true, contrast: true, autoSend: true, language: "auto",
        }));
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error: Error) => errors.push(error.message));
      await page.route("**/api/speech/voices", (route: any) => route.fulfill({ json: { voices: [] } }));
      await page.goto("http://localhost:5173", { waitUntil: "networkidle" });
      const response = page.waitForResponse((r: any) => /^\/api\/turn(?:\/[a-f0-9-]+)?$/.test(new URL(r.url()).pathname) && r.status() === 200);
      if (mobile) await page.locator("#dictation").fill("ऐप रीसेट करें।");
      else await page.getByRole("button", { name: "Reset app & disconnect Swiggy", exact: true }).click();
      const result = await (await response).json();
      assert.equal(result.effect, "reset");
      assert.equal(result.swiggyConnected, false);
      await page.locator(".catalog").waitFor();
      await page.waitForFunction(() => {
        const prefs = JSON.parse(localStorage.getItem("vocal-simple-preferences") || "{}");
        return prefs.large === false && prefs.contrast === false && prefs.muted === false;
      });
      assert.doesNotMatch(JSON.stringify(await load(sid)), /Old private|old-query|Old Milk/);
      assert.deepEqual(await getSecret(sid), { useOAuth: true });
      // Reload proves both server state and browser preferences were persisted.
      await page.reload({ waitUntil: "networkidle" });
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("vocal-simple-preferences")!).large), false);
      const state = await (await context.request.get("http://localhost:5173/api/state")).json();
      assert.equal(state.swiggyConnected, false);
      assert.equal(state.experience.address, null);
      assert.deepEqual(state.state.cart, []);
      // Exercise the reconnect action, intercepting only the external login URL.
      await page.route("**/api/swiggy/connect", (route: any) => route.fulfill({ json: { url: "http://localhost:5173/test-sign-in" } }));
      await page.route("**/test-sign-in", (route: any) => route.fulfill({ contentType: "text/html", body: "<h1>Sign into another Swiggy account</h1>" }));
      // Force English for this navigation check so it requires no translation.
      await context.request.post("http://localhost:5173/api/turn", {
        data: { text: "speak English", fromControl: true, requestId: randomUUID() },
      });
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("#dictation").fill("connect swiggy");
      await page.locator("#dictation").press("Enter");
      await page.waitForURL("**/test-sign-in");
      assert.deepEqual(errors, []);
      console.log(`${mobile ? "mobile Hindi voice" : "desktop Settings button"}: full reset, credential removal, preferences, reload and fresh sign-in passed.`);
    } finally {
      await context.close();
      await deleteSecret(sid);
      await rm(path.join(process.env.DATA_DIR || "./data", `${sid}.json`), { force: true });
    }
  }
} finally { await browser.close(); }
