const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// The backend may take longer than Netlify's 26-second proxy limit. A POST starts
// a journaled job once; only side-effect-free GETs are repeated while it runs.
export async function request<T>(url: string, body?: unknown): Promise<T> {
  const isTurn = url === "/api/turn" && body !== undefined;
  const deadline = Date.now() + (isTurn ? 300000 : body === undefined ? 120000 : 45000);
  let target = isTurn ? `${url}?async=1` : url;
  let payload = body;
  let polling = false;
  while (Date.now() < deadline) {
    let response: Response;
    try {
      response = await fetch(target, {
        method: payload === undefined ? "GET" : "POST",
        headers: payload === undefined ? {} : { "Content-Type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal: AbortSignal.timeout(Math.min(20000, Math.max(1, deadline - Date.now()))),
      });
    } catch {
      if (payload !== undefined) throw new Error("Couldn't confirm the request. Retry to check the same request's result.");
      await pause(1500);
      continue;
    }
    // A sleeping Render Free instance can return an HTML 502/503/504 while
    // waking. Retry reads, never the original POST.
    if (payload === undefined && [502, 503, 504].includes(response.status)) {
      await pause(1500);
      continue;
    }
    let data: any;
    try { data = await response.json(); }
    catch {
      if (payload === undefined && response.ok) { await pause(1500); continue; }
      throw new Error("The backend is waking up or unavailable. Please try again shortly.");
    }
    if (!response.ok) throw new Error(data.error || "The request couldn't be completed.");
    if (response.status !== 202) return data as T;
    if (!isTurn || typeof data.pollUrl !== "string" || !/^\/api\/turn\/[a-f0-9-]{36}$/.test(data.pollUrl)) {
      throw new Error("The server returned an invalid request-status URL.");
    }
    const expected = (body as { requestId: string }).requestId;
    if (data.pollUrl !== `/api/turn/${expected}`) throw new Error("The server returned a different request ID.");
    target = data.pollUrl;
    payload = undefined;
    polling = true;
    await pause(1000);
  }
  throw new Error(polling ? "The request is still pending. Retry to check the same request's result."
    : "The backend is taking too long to wake up. Please try again shortly.");
}
