import test from "node:test";
import assert from "node:assert/strict";
import { chooseNativeVoice, nativeVoices, synthesize } from "./speech.js";

test("native speech never substitutes an English voice for Hindi", () => {
  const voices = [{ name: "Rishi", language: "en-IN" }, { name: "Lekha", language: "hi-IN" }];
  assert.equal(chooseNativeVoice(voices, "hi")?.name, "Lekha");
  assert.equal(chooseNativeVoice(voices.slice(0, 1), "hi"), undefined);
});
test("installed macOS Hindi voice produces speech for prose with no numerals", { skip: process.platform !== "darwin" }, async t => {
  if (!chooseNativeVoice(await nativeVoices(), "hi")) return t.skip("Hindi voice is not installed.");
  const wav = await synthesize("नमस्ते। आपकी टोकरी में दूध है। क्या आप कुछ और लेना चाहेंगे?", "hi", false);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  // At 22 kHz PCM16, over one second of audio; numeral-only silence fails.
  assert.ok(wav.length > 44100);
});
