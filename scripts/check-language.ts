// Runs against this machine's selected language service; never calls Swiggy.
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { llmConfig } from "../server/llm.js";
import { normalize, translateReply } from "../server/language.js";

const config = llmConfig();
let revision = "unavailable (source archive/container)";
try { revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* Git is optional. */ }
const hash = createHash("sha256");
for (const file of ["server/language.ts", "server/llm.ts", "server/conversation.ts"]) {
  hash.update(await readFile(new URL(`../${file}`, import.meta.url)));
}
let endpoint = "invalid";
try { const url = new URL(config.baseUrl); endpoint = `${url.protocol}//${url.host}${url.pathname}`; } catch { /* Report invalid config below. */ }
console.log(JSON.stringify({ revision, sourceHash: hash.digest("hex").slice(0, 16), provider: config.provider, model: config.model, endpoint, configured: config.configured }, null, 2));
if (!config.configured || config.provider === "demo") {
  console.error(config.configurationError || "Choose LM Studio or Groq to test live translation.");
  process.exitCode = 1;
} else {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    const hasJsonInstruction = body.messages?.some((m: { content: string }) => /json/i.test(m.content)) ?? false;
    console.log(JSON.stringify({ request: "language", responseFormat: body.response_format?.type ?? "none", hasJsonInstruction }));
    if (body.response_format?.type === "json_object" && !hasJsonInstruction) throw new Error("JSON instruction missing in outgoing request.");
    const response = await original(input, init);
    console.log(JSON.stringify({ responseStatus: response.status }));
    return response;
  };
  try {
    console.log(JSON.stringify({ milk: await normalize("मुझे दूध चाहिए", "en") }));
    // A branded/sized request exercises the real interpretation API too.
    console.log(JSON.stringify({ interpretation: await normalize("मुझे अमूल का एक लीटर दूध दिखाइए।", "hi") }));
    console.log(JSON.stringify({ translation: await translateReply("Your basket is saved. No order has been placed.", "hi") }));
    console.log("Language checks passed. This tests the current source/configuration; restart the serving process to use it.");
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  } finally { globalThis.fetch = original; }
}
