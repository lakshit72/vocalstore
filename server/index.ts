import "dotenv/config";
import express from "express";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { catalog } from "./catalog.js";
import { apply, initialState, localCommand, parse } from "./engine.js";
import { interpret, llmConfig } from "./llm.js";
import { load, locked, save } from "./store.js";
import * as swiggy from "./swiggy.js";
import type { Intent } from "../shared/types.js";
import { initialExperience, turn } from "./conversation.js";
import { labelsFor } from "./language.js";
import { english } from "../shared/labels.js";
import { nativeVoices, synthesize } from "./speech.js";
import { recoverSearch } from "./context.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  // Same-origin browser API. Reject cross-site mutations, including cookie-based sessions.
  if (req.method === "POST" && req.headers.origin) {
    try {
      const origin = new URL(req.headers.origin);
      const localDevelopment = process.env.NODE_ENV !== "production" && ["http://localhost:5173", "http://127.0.0.1:5173"].includes(origin.origin);
      if (origin.host !== req.headers.host && !localDevelopment) return void res.status(403).json({ error: "Cross-origin requests aren't allowed." });
    } catch { return void res.status(403).json({ error: "Invalid origin." }); }
  }
  let id = req.headers.cookie?.match(/(?:^|;\s*)vocal_session=([a-f0-9-]{36})(?:;|$)/)?.[1];
  if (!id) {
    id = randomUUID();
    res.cookie("vocal_session", id, { httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: 30 * 86400000, path: "/" });
  }
  res.locals.sid = id;
  if (req.path.startsWith("/api")) res.setHeader("Cache-Control", "no-store");
  next();
});
app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.get("/api/speech/voices", async (_req, res) => res.json({ voices: await nativeVoices() }));
app.post("/api/speech", async (req, res) => {
  const input = z.object({
    text: z.string().trim().min(1).max(5000),
    language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/),
    slow: z.boolean().default(false),
  }).parse(req.body);
  const audio = await locked(`speech:${res.locals.sid}`, () => synthesize(input.text, input.language, input.slow));
  res.type("audio/wav").send(audio);
});
app.get("/api/state", async (_req, res) => {
  const record = await load(res.locals.sid);
  recoverSearch(record);
  const config = llmConfig();
  const experience = record.experience ?? initialExperience();
  const labels = await labelsFor(experience.language).catch(() => english);
  res.json({ state: record.state, catalog, experience, labels, provider: config.provider, configured: config.configured, swiggyConnected: await swiggy.connected(res.locals.sid) });
});
app.post("/api/turn", async (req, res) => {
  const input = z.object({
    text: z.string().trim().min(1).max(2000), requestId: z.string().uuid(),
    fromControl: z.boolean().optional(),
    language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/).optional(),
  }).parse(req.body);
  const sid = res.locals.sid as string;
  const result = await locked(sid, async () => {
    const record = await load(sid);
    if (record.turns?.[input.requestId]) return record.turns[input.requestId];
    const response = await turn(sid, record, input.text, input.fromControl, input.language);
    // Snapshot each result; later turns must not alter cached request outcomes.
    record.turns ??= {};
    record.turns[input.requestId] = structuredClone(response);
    for (const id of Object.keys(record.turns).slice(0, -15)) delete record.turns[id];
    await save(sid, record);
    return response;
  });
  res.json(result);
});
const bodySchema = z.object({ text: z.string().trim().min(1).max(2000), requestId: z.string().uuid() });
app.post("/api/chat", async (req, res) => {
  const { text, requestId } = bodySchema.parse(req.body);
  const sid = res.locals.sid as string;
  const result = await locked(sid, async () => {
    const record = await load(sid);
    if (record.requests[requestId]) return record.requests[requestId];
    const s = record.state;
    let reply = localCommand(s, text);
    if (!reply) {
      const intent = parse(text, s);
      // Confirmation is accepted only by the explicit parser, never inferred by an LLM.
      if (intent?.action === "confirm" || intent?.action === "cancel" || intent?.action === "checkout" || intent?.action === "help" || intent?.action === "orders") {
        reply = apply(s, intent);
      } else {
        const config = llmConfig();
        let intents: Intent[] | undefined;
        // Simple, fully understood requests don't need model inference. This also
        // preserves omitted quantities (and therefore purchase-history defaults).
        const simpleList = /^(?:order|add|get)(?: me)? (?:my usual )?(?:milk|bread)(?: and (?:milk|bread))?[.!]?$/i.test(text.trim());
        const direct = simpleList ? text.split(/\s+and\s+/i).map(part => parse(part, s)) : [];
        if (simpleList && direct.every(item => item !== null)) {
          intents = direct.filter(item => item !== null);
        } else if (config.provider !== "demo" && config.configured) {
          try { intents = await interpret(text, s); }
          catch (error) { reply = `${(error as Error).message} Your basket hasn't changed.`; }
        } else {
          const parts = text.split(/\s+(?:and|aur|और)\s+/i).slice(0, 5);
          intents = parts.map(part => parse(part, s)).filter(x => x !== null);
        }
        if (intents?.length) {
          const replies: string[] = [];
          if (intents[0].action === "select" && s.queue.length) {
            intents.push(...s.queue.map(item => JSON.parse(item) as Intent));
          }
          s.queue = [];
          for (let i = 0; i < intents.length; i++) {
            replies.push(apply(s, intents[i]));
            if (s.options.length && i < intents.length - 1) {
              s.queue = intents.slice(i + 1).map(x => JSON.stringify(x));
              replies.push("Let's choose this item first, then we'll continue your list.");
              break;
            }
          }
          reply = replies.join(" ");
        }
        reply ??= "I didn't catch a product or command. Try “search for bread”, “order milk”, “read my basket”, or “help”. The built-in demo assistant supports simple English and some Hindi shopping terms; connect an LLM for broader language understanding.";
      }
    }
    s.messages.push({ id: randomUUID(), role: "user", text }, { id: randomUUID(), role: "assistant", text: reply });
    s.messages = s.messages.slice(-60);
    const response = { state: structuredClone(s), reply };
    record.requests[requestId] = response;
    const keys = Object.keys(record.requests);
    for (const key of keys.slice(0, -25)) delete record.requests[key];
    await save(sid, record);
    return response;
  });
  res.json(result);
});
app.post("/api/reset", async (_req, res) => {
  await locked(res.locals.sid, () => save(res.locals.sid, { state: initialState(), requests: {} }));
  res.json({ ok: true });
});
app.post("/api/swiggy/connect", async (_req, res) => res.json({ url: await swiggy.begin(res.locals.sid) }));
app.get("/api/swiggy/callback", async (req, res) => {
  try {
    if (req.query.error) throw new Error("Swiggy sign-in was not completed.");
    await swiggy.finish(res.locals.sid, z.string().parse(req.query.state), z.string().parse(req.query.code));
    await locked(res.locals.sid, async () => {
      const record = await load(res.locals.sid);
      record.experience ??= initialExperience();
      record.experience.store = "swiggy";
      record.experience.view = "catalog";
      record.experience.products = [];
      await save(res.locals.sid, record);
    });
    res.redirect("/?swiggy=connected");
  } catch (error) {
    res.redirect(`/?swiggy=failed&reason=${encodeURIComponent((error as Error).message)}`);
  }
});
app.post("/api/swiggy/search", async (req, res) => {
  const { query, addressId } = z.object({ query: z.string().trim().min(1).max(200), addressId: z.string().min(1) }).parse(req.body);
  res.json({ products: await swiggy.liveSearch(res.locals.sid, query, addressId) });
});
app.use(express.static(path.resolve("dist")));
app.get("/{*path}", (_req, res) => res.sendFile(path.resolve("dist/index.html")));
app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const validation = error instanceof z.ZodError;
  res.status(validation ? 400 : 502).json({ error: validation ? "Please check your request and try again." : error.message || "Something went wrong. Please try again." });
});
app.listen(Number(process.env.PORT || 3001), "0.0.0.0", () => console.log(`Vocal Store API ready on port ${process.env.PORT || 3001}`));
