import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { hostedStorage, readHosted, writeHosted, deleteHosted } from "./hosted-storage.js";

// Persist provider credentials across development restarts, encrypted separately
// from shopping history. Hosted storage uses a stable backend environment key;
// local development keeps its key in the private, gitignored data directory.
const dir = () => path.join(process.env.DATA_DIR || "./data", "credentials");
let keyPromise: Promise<Buffer> | undefined;
function key() {
  if (process.env.CREDENTIALS_KEY) {
    if (!/^[a-f0-9]{64}$/i.test(process.env.CREDENTIALS_KEY)) throw new Error("CREDENTIALS_KEY must be 64 hexadecimal characters (32 random bytes).");
    return Promise.resolve(Buffer.from(process.env.CREDENTIALS_KEY, "hex"));
  }
  if (hostedStorage()) throw new Error("Set a persistent CREDENTIALS_KEY on the backend before using hosted storage.");
  return keyPromise ??= (async () => {
    await mkdir(dir(), { recursive: true, mode: 0o700 });
    const file = path.join(dir(), "key");
    try { return await readFile(file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    const value = randomBytes(32);
    try { await writeFile(file, value, { mode: 0o600, flag: "wx" }); return value; }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return readFile(file); throw e; }
  })();
}
function filename(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid session.");
  return path.join(dir(), `${id}.enc`);
}
export async function putSecret(id: string, value: unknown) {
  const file = filename(id);
  const k = await key();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  const encrypted = Buffer.concat([iv, cipher.getAuthTag(), data]);
  if (hostedStorage()) {
    await writeHosted("credentials", id, { ciphertext: encrypted.toString("base64") });
    return;
  }
  await mkdir(dir(), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, encrypted, { mode: 0o600 });
  await rename(temporary, file);
}
export async function getSecret<T>(id: string): Promise<T | null> {
  try {
    const file = filename(id);
    const remote = hostedStorage() ? await readHosted<{ ciphertext: string }>("credentials", id) : undefined;
    if (remote === null) return null;
    const data = remote ? Buffer.from(remote.ciphertext, "base64") : await readFile(file);
    const decipher = createDecipheriv("aes-256-gcm", await key(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Saved Swiggy connection couldn't be read. Please reconnect.");
  }
}
export async function deleteSecret(id: string) {
  filename(id);
  if (hostedStorage()) { await deleteHosted("credentials", id); return; }
  await unlink(filename(id)).catch(e => { if (e.code !== "ENOENT") throw e; });
}
