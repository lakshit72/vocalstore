type Namespace = "sessions" | "credentials";

export function hostedStorage() {
  const backend = process.env.STORAGE_BACKEND || "file";
  if (!["file", "supabase"].includes(backend)) throw new Error("STORAGE_BACKEND must be file or supabase.");
  return backend === "supabase";
}

async function call(namespace: Namespace, id: string, method: "GET" | "POST" | "DELETE", value?: unknown) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the backend.");
  const url = new URL("/rest/v1/vocal_store_data", base);
  if (url.protocol !== "https:") throw new Error("SUPABASE_URL must use HTTPS.");
  if (method === "POST") url.searchParams.set("on_conflict", "namespace,id");
  else {
    url.searchParams.set("namespace", `eq.${namespace}`);
    url.searchParams.set("id", `eq.${id}`);
    if (method === "GET") url.searchParams.set("select", "value");
  }
  const response = await fetch(url, {
    method, signal: AbortSignal.timeout(15000),
    headers: {
      apikey: key,
      // New Supabase secret keys use apikey; legacy service_role JWTs also use
      // the Authorization header. Neither is sent to the browser.
      ...(!key.startsWith("sb_secret_") ? { Authorization: `Bearer ${key}` } : {}),
      "Content-Type": "application/json",
      ...(method === "POST" ? { Prefer: "resolution=merge-duplicates,return=minimal" } : {}),
    },
    body: method === "POST" ? JSON.stringify({ namespace, id, value }) : undefined,
  }).catch(() => { throw new Error("Hosted storage could not be reached. Check the Supabase project is running."); });
  if (!response.ok) throw new Error(`Hosted storage returned HTTP ${response.status}. Check the database setup and backend Supabase key.`);
  if (method === "GET") {
    const rows = await response.json() as Array<{ value: unknown }>;
    if (!Array.isArray(rows)) throw new Error("Hosted storage returned an invalid response.");
    return rows[0]?.value ?? null;
  }
  return null;
}

export async function readHosted<T>(namespace: Namespace, id: string): Promise<T | null> {
  return await call(namespace, id, "GET") as T | null;
}
export async function writeHosted(namespace: Namespace, id: string, value: unknown) {
  await call(namespace, id, "POST", value);
}
export async function deleteHosted(namespace: Namespace, id: string) {
  await call(namespace, id, "DELETE");
}
