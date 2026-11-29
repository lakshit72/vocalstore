import test from "node:test";
import assert from "node:assert/strict";
import { restorePreferences } from "../shared/preferences.js";

test("legacy request-error setting is repaired without losing accessibility preferences", () => {
  const p = restorePreferences('{"autoSend":false,"large":true,"slow":true,"muted":true,"language":"hi"}');
  assert.equal(p.autoSend, true);
  assert.equal(p.large, true);
  assert.equal(p.slow, true);
  assert.equal(p.muted, true);
  assert.equal(p.language, "hi");
  assert.equal(p.version, 2);
});
test("an explicit new-version choice stays off across reloads", () => {
  const p = restorePreferences('{"version":2,"autoSend":false}');
  assert.equal(restorePreferences(JSON.stringify(p)).autoSend, false);
});
test("malformed preferences recover to automatic submission", () => {
  for (const raw of [null, "null", "broken", '{"autoSend":"false"}']) assert.equal(restorePreferences(raw).autoSend, true);
});
