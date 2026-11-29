import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const exec = promisify(execFile);
type Voice = { name: string; language: string };
let discovered: Promise<Voice[]> | undefined;
export function nativeVoices(): Promise<Voice[]> {
  return discovered ??= (async () => {
    if (process.platform !== "darwin") return [];
    try {
      const { stdout } = await exec("/usr/bin/say", ["-v", "?"], { timeout: 5000 });
      return stdout.split("\n").flatMap(line => {
        const match = line.match(/^(.+?)\s+([a-z]{2,3}_[A-Z0-9]+)\s+#/);
        return match ? [{ name: match[1].trim(), language: match[2].replace("_", "-") }] : [];
      });
    } catch { return []; }
  })();
}
export function chooseNativeVoice(voices: Voice[], language: string) {
  const code = language.toLowerCase().split("-")[0];
  const preferred: Record<string, string> = { en: "Rishi", hi: "Lekha", ta: "Vani", te: "Geeta", bn: "Piya", kn: "Soumya" };
  const matching = voices.filter(v => v.language.toLowerCase().split("-")[0] === code);
  return matching.find(v => v.name === preferred[code]) ?? matching[0];
}
export async function synthesize(text: string, language: string, slow: boolean): Promise<Buffer> {
  const voice = chooseNativeVoice(await nativeVoices(), language);
  if (!voice) throw new Error("No native voice is installed for this language.");
  const directory = await mkdtemp(path.join(tmpdir(), "vocal-speech-"));
  try {
    const file = path.join(directory, "reply.wav");
    await new Promise<void>((resolve, reject) => {
      // Text goes over stdin. Neither voice names nor text enter a shell.
      const child = spawn("/usr/bin/say", [
        "-v", voice.name, "-r", slow ? "135" : "165",
        "-o", file, "--file-format=WAVE", "--data-format=LEI16@22050", "-f", "-",
      ], { stdio: ["pipe", "ignore", "pipe"], timeout: 30000 });
      child.on("error", reject);
      child.stdin.on("error", reject);
      child.stderr.resume();
      child.on("close", code => code === 0 ? resolve() : reject(new Error("Native speech generation failed.")));
      child.stdin.end(text);
    });
    return await readFile(file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
