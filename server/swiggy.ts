import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import type { Address, LiveCart, LiveLine, LiveProduct } from "../shared/types.js";
import { getSecret, putSecret } from "./vault.js";
import { removalOutcomes } from "./removal.js";
import { SwiggyConnections, SwiggyRateLimit } from "./swiggy-connection.js";

const connections = new SwiggyConnections();

type Auth = { access_token: string; refresh_token?: string; expiresAt: number };
type Stored = { useOAuth?: boolean; auth?: Auth; pending?: { state: string; verifier: string; clientId: string; redirect: string; createdAt: number } };
const base = () => (process.env.SWIGGY_BASE_URL || "https://mcp.swiggy.com").replace(/\/$/, "");
const redirect = () => process.env.SWIGGY_REDIRECT_URI || "http://localhost:5173/api/swiggy/callback";
export async function connected(sid: string) {
  const stored = await getSecret<Stored>(sid);
  return Boolean(stored?.auth || (!stored?.useOAuth && process.env.SWIGGY_ACCESS_TOKEN));
}
export async function disconnect(sid: string) {
  // Atomically replace tokens and pending OAuth state with a non-secret marker.
  // Opt out of a server-wide development token too, so reset really signs out.
  await putSecret(sid, { useOAuth: true } satisfies Stored);
  await connections.reset(sid);
}
async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Swiggy sign-in returned ${res.status}. Check that ${redirect()} is an allowed callback in Swiggy Builders.`);
  return res.json();
}
export async function begin(sid: string) {
  const discovery = await fetch(`${base()}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(10000) });
  if (!discovery.ok) throw new Error("Swiggy authentication is unavailable. Please try again.");
  const metadata = await discovery.json();
  // Only use discovery endpoints on our configured Swiggy host.
  const endpoint = (value: string) => {
    if (new URL(value).origin !== new URL(base()).origin) throw new Error("Unexpected Swiggy authentication endpoint.");
    return value;
  };
  const registration = await post(endpoint(metadata.registration_endpoint), {
    client_name: "Vocal Store", redirect_uris: [redirect()],
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
  });
  if (!registration.client_id) throw new Error("Swiggy did not return a client registration.");
  const state = randomBytes(32).toString("hex");
  const verifier = randomBytes(32).toString("base64url");
  const stored = await getSecret<Stored>(sid) || {};
  await putSecret(sid, { ...stored, pending: { state, verifier, clientId: registration.client_id, redirect: redirect(), createdAt: Date.now() } });
  const params = new URLSearchParams({
    response_type: "code", client_id: registration.client_id, redirect_uri: redirect(), state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", scope: "mcp:tools",
  });
  return `${endpoint(metadata.authorization_endpoint)}?${params}`;
}
export async function finish(sid: string, state: string, code: string) {
  const stored = await getSecret<Stored>(sid);
  const entry = stored?.pending;
  if (!entry || entry.state !== state || Date.now() - entry.createdAt > 600000) throw new Error("This login expired or was opened in another browser. Connect Swiggy again.");
  const token = await post(`${base()}/auth/token`, { grant_type: "authorization_code", code, code_verifier: entry.verifier, redirect_uri: entry.redirect, client_id: entry.clientId });
  if (!token.access_token) throw new Error("Swiggy didn't return an access token.");
  await putSecret(sid, { useOAuth: true, auth: { ...token, expiresAt: Date.now() + (token.expires_in || 3600) * 1000 } });
  await connections.reset(sid);
}
async function access(sid: string, refresh = false): Promise<string> {
  const stored = await getSecret<Stored>(sid);
  const auth = stored?.auth;
  if (!auth && !stored?.useOAuth && process.env.SWIGGY_ACCESS_TOKEN) return process.env.SWIGGY_ACCESS_TOKEN;
  if (!auth) throw new Error("Connect Swiggy to see real Instamart products. Your demo basket stays separate.");
  if (refresh || auth.expiresAt < Date.now() + 60000) {
    if (!auth.refresh_token) throw new Error("Your Swiggy login expired. Please reconnect.");
    const token = await post(`${base()}/auth/token`, { grant_type: "refresh_token", refresh_token: auth.refresh_token });
    if (!token.access_token) throw new Error("Please reconnect your Swiggy account.");
    await putSecret(sid, { ...stored, auth: { ...token, refresh_token: token.refresh_token || auth.refresh_token, expiresAt: Date.now() + (token.expires_in || 3600) * 1000 } });
    return token.access_token;
  }
  return auth.access_token;
}
export function unpack(result: Record<string, unknown>): Record<string, any> {
  let payload: any = result.structuredContent;
  if (!payload || !Object.keys(payload).length) {
    const text = (result.content as Array<{ text?: string }> | undefined)?.find(c => c.text)?.text;
    try { payload = JSON.parse(text || "{}"); } catch {
      throw new Error(result.isError ? "Swiggy couldn't complete that request. Check your account and try again." : "Swiggy returned an unsupported response.");
    }
  }
  if (result.isError || payload.success === false) throw new Error(`Swiggy: ${String(payload.error?.message || payload.message || "request failed").slice(0, 300)}`);
  return payload.data ?? payload;
}
type Call = (name: string, args: Record<string, unknown>) => Promise<Record<string, any>>;
export function commerceFailure(error: { code?: number; status?: number; message?: string }, mutating: boolean): Error {
  if (error.code === 429 || error.status === 429 || /\b429\b|rate.limit/i.test(error.message ?? "")) {
    const reason = error instanceof SwiggyRateLimit ? error.message : "Swiggy is rate limiting requests (429). Its reset time is unknown.";
    return new Error(`${reason}${mutating ? " The cart change wasn't verified; read your basket before retrying it." : " No cart change was sent."}`);
  }
  if (mutating) return new Error(`Swiggy didn't confirm the cart change.${error.message?.startsWith("Swiggy:") ? ` ${error.message.slice(0, 300)}` : ""} Say “show my basket” to check it before trying again.`);
  return error instanceof Error ? error : new Error(error.message || "Swiggy is unavailable. Please try again.");
}
async function session<T>(sid: string, task: (call: Call) => Promise<T>, retry = true): Promise<T> {
  let mutating = false;
  try {
    connections.check(sid);
    const token = await access(sid);
    return await connections.run(sid, `${base()}/im`, token, async ({ client, tools }) => task(async (name, args) => {
      if (!["get_addresses", "search_products", "get_cart", "update_cart", "clear_cart"].includes(name)) throw new Error("This commerce action isn't enabled.");
      if (!tools.has(name)) throw new Error(`Your Swiggy account doesn't expose ${name}. Check your builder access.`);
      if (name === "update_cart" || name === "clear_cart") mutating = true;
      return unpack(await client.callTool({ name, arguments: args }, undefined, { timeout: 20000 }));
    }));
  } catch (error) {
    const e = error as { code?: number; status?: number; message?: string };
    if (retry && !mutating && (e.code === 401 || e.status === 401 || e.code === -32001)) {
      await access(sid, true);
      return session(sid, task, false);
    }
    throw commerceFailure(e, mutating);
  }
}
export async function addresses(sid: string): Promise<Address[]> {
  return session(sid, async call => {
    const all: Address[] = [];
    for (let page = 1; page <= 10; page++) {
      const data = await call("get_addresses", { page });
      const rows = z.array(z.object({ id: z.union([z.string(), z.number()]).transform(String), addressLine: z.string(), addressCategory: z.string().optional(), addressTag: z.string().optional() })).parse(data.addresses ?? []);
      all.push(...rows.map(a => ({ id: a.id, label: a.addressTag || a.addressCategory || "Saved address", address: a.addressLine })));
      if (!data.pagination?.hasMore) break;
    }
    return all;
  });
}
export function productsFrom(data: Record<string, any>): LiveProduct[] {
  const products: LiveProduct[] = [];
  for (const product of data.products ?? []) {
    for (const v of product.variations ?? []) {
      if (!v.skuId || !v.spinId || !Number.isFinite(Number(v.price?.offerPrice))) continue;
      products.push({
        id: String(v.skuId), spinId: String(v.spinId), name: String(v.displayName || product.displayName),
        pack: String(v.quantityDescription || ""), price: Number(v.price.offerPrice), available: Boolean(v.isInStockAndAvailable),
        image: typeof v.imageUrl === "string" && v.imageUrl.startsWith("https://") ? v.imageUrl : undefined,
        maxQuantity: Number.isInteger(v.maxQuantity) ? v.maxQuantity : undefined,
      });
    }
  }
  return products.slice(0, 30);
}
export async function liveSearch(sid: string, query: string, addressId: string): Promise<LiveProduct[]> {
  return session(sid, async call => productsFrom(await call("search_products", { query, addressId })));
}
export function cartFrom(data: Record<string, any>): LiveCart {
  const items: LiveLine[] = (data.items ?? []).map((line: any) => {
    const row = z.object({
      skuId: z.string().min(1), spinId: z.string().min(1), itemName: z.string(),
      quantity: z.number().int().min(0), discountedFinalPrice: z.number(), itemVariant: z.string().optional(),
      isInStockAndAvailable: z.boolean(), maxQuantity: z.number().optional(),
    }).parse(line);
    return { id: row.skuId, spinId: row.spinId, name: row.itemName, pack: row.itemVariant || "", price: row.discountedFinalPrice, quantity: row.quantity, available: row.isInStockAndAvailable, maxQuantity: row.maxQuantity };
  });
  return {
    items, total: String(data.billBreakdown?.toPay?.value ?? data.cartTotalAmount ?? ""),
    addressId: data.selectedAddressDetails?.id ? String(data.selectedAddressDetails.id) : undefined,
    warning: [data.addressWarning, data.cartWarning?.message, data.unserviceableItems?.length ? "Some items are unavailable at this address." : ""].filter(Boolean).join(" ") || undefined,
  };
}
export async function liveCart(sid: string): Promise<LiveCart> {
  return session(sid, async call => cartFrom(await call("get_cart", {})));
}
// A simulated order is local history only. This operation empties the real
// basket; it never calls a checkout, payment or order-placement API.
export async function clearLiveCart(sid: string, addressId: string): Promise<{ before: LiveCart; after: LiveCart }> {
  return session(sid, call => clearCartWith(call, addressId));
}
export async function clearCartWith(call: Call, addressId: string): Promise<{ before: LiveCart; after: LiveCart }> {
  const raw = await call("get_cart", {});
  if (!Array.isArray(raw.items)) throw new Error("Swiggy didn't return readable basket items. Please read your basket again before completing the simulation.");
  const before = cartFrom(raw);
  if (!before.items.length) return { before, after: before };
  if (!before.addressId || !sameAddress(before.addressId, addressId)) throw new CartAddressConflict(before);
  // clear_cart has its own contract; it does NOT return an InstamartCart.
  const result = await call("clear_cart", {});
  if (result.verified === true) {
    return { before, after: { items: [], total: "", addressId: before.addressId } };
  }
  if (result.verified === null && result.acknowledged === true) {
    // Read once after acknowledgment; never repeat the mutation.
    const after = await call("get_cart", {});
    if (!Array.isArray(after.items)) throw new Error("Swiggy acknowledged clearing the basket but its contents couldn't be verified. Read your basket before trying again.");
    return { before, after: cartFrom(after) };
  }
  throw new Error("Swiggy didn't verify clearing the basket. Read your basket before trying again.");
}
export function sameAddress(left: string, right: string): boolean {
  // get_addresses returns "<saved-address-id>__<opaque-suffix>", while
  // get_cart.selectedAddressDetails.id can return only the saved-address ID.
  // Normalize only for comparison; send the original returned ID to Swiggy.
  const identity = (id: string) => id.match(/^([a-zA-Z0-9]+)__[a-zA-Z0-9_-]+$/)?.[1] ?? id;
  return Boolean(left && right) && identity(left) === identity(right);
}
export class CartAddressConflict extends Error {
  constructor(public readonly cart: LiveCart) {
    super("Your Swiggy basket belongs to a different address. Say “change address” to select that address, or manage the existing basket in Swiggy.");
    this.name = "CartAddressConflict";
  }
}
export function mergeCart(current: LiveCart, product: LiveProduct, quantity: number, addressId: string, replace = false, addressConfirmed = false) {
  if (!addressConfirmed && current.items.length && (!current.addressId || !sameAddress(current.addressId, addressId))) throw new CartAddressConflict(current);
  const previous = current.items.find(i => i.id === product.id);
  const amount = replace ? quantity : (previous?.quantity || 0) + quantity;
  if (!Number.isInteger(amount) || amount < 0 || amount > (product.maxQuantity ?? 20)) throw new Error(`Please choose a whole number of packs, up to ${product.maxQuantity ?? 20}.`);
  if (amount > 0 && !product.available) throw new Error("That product is out of stock. Please choose another option.");
  const items = current.items.filter(i => i.id !== product.id).map(i => ({ skuId: i.id, spinId: i.spinId, quantity: i.quantity }));
  if (amount) items.push({ skuId: product.id, spinId: product.spinId, quantity: amount });
  return items;
}
export async function updateLiveCart(sid: string, product: LiveProduct, quantity: number, addressId: string, replace = false, addressConfirmed = false): Promise<LiveCart> {
  return session(sid, async call => {
    const current = cartFrom(await call("get_cart", {}));
    const items = mergeCart(current, product, quantity, addressId, replace, addressConfirmed);
    const result = await call("update_cart", { selectedAddressId: addressId, items });
    const cart = cartFrom(result);
    if (result.reducedQuantityItems?.length || result.removedOutOfStockItems?.length) {
      cart.warning = "Swiggy adjusted quantities or removed unavailable items. Please review the returned basket.";
    }
    return cart;
  });
}
export function removeCartItems(current: LiveCart, ids: string[], addressId: string) {
  if (!current.addressId || !sameAddress(current.addressId, addressId)) throw new Error("Please select your basket's delivery address before removing items.");
  if (!ids.length || ids.some(id => !current.items.some(p => p.id === id))) throw new Error("Your basket changed. Please read it again before removing items.");
  const removed = new Set(ids);
  return current.items.filter(p => !removed.has(p.id)).map(p => ({ skuId: p.id, spinId: p.spinId, quantity: p.quantity }));
}
export async function removeLiveItems(sid: string, ids: string[], addressId: string): Promise<LiveCart> {
  return session(sid, async call => {
    const current = cartFrom(await call("get_cart", {}));
    const items = removeCartItems(current, ids, addressId);
    const result = cartFrom(await call("update_cart", { selectedAddressId: addressId, items }));
    result.removal = removalOutcomes(current, result, ids);
    const retained = result.items.filter(p => ids.includes(p.id));
    if (retained.length) result.warning = [result.warning, `Still in the basket after the removal request: ${retained.map(p => `${p.name}, ${p.pack}`).join("; ")}.`].filter(Boolean).join(" ");
    return result;
  });
}
