import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function netlifyRedirects(origin: string | undefined) {
  if (!origin) throw new Error("Set API_ORIGIN to your Render backend URL in Netlify's build environment.");
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("API_ORIGIN must be an HTTPS origin such as https://vocal-store-api.onrender.com (no path, credentials or query).");
  }
  return `/api/*  ${url.origin}/api/:splat  200!\n/*  /index.html  200\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeFile("dist/_redirects", netlifyRedirects(process.env.API_ORIGIN));
  await writeFile("dist/_headers", `/index.html\n  Cache-Control: no-cache\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: same-origin\n`);
  console.log("Netlify proxy and SPA routing generated. No backend secrets were embedded.");
}
