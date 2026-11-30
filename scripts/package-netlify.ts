import { cp, mkdir, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const build = spawnSync("npm", ["run", "build:netlify"], { stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);
const directory = path.resolve("artifacts/netlify");
await mkdir(directory, { recursive: true });
await rm(path.join(directory, "frontend"), { recursive: true, force: true });
await cp("dist", path.join(directory, "frontend"), { recursive: true });
for (const file of ["NETLIFY.md", "supabase.sql", "render.env.example"]) {
  await cp(path.join("deployment", file), path.join(directory, file));
}
await cp("render.yaml", path.join(directory, "render.yaml"));
const zip = path.resolve("artifacts/vocal-store-netlify.zip");
await rm(zip, { force: true });
const result = spawnSync("zip", ["-qr", zip, "."], { cwd: directory, stdio: "inherit" });
if (result.status !== 0) throw new Error("Install zip, or use artifacts/netlify/frontend directly with Netlify Drop.");
console.log(`Deployment kit: ${zip}\nUpload only artifacts/netlify/frontend to Netlify Drop. The other files are backend setup instructions.`);
