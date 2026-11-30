import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export class SwiggyRateLimit extends Error {
  readonly code = 429;
  constructor(readonly retryAt: number, readonly providerRetry: boolean, now: number) {
    super(`Swiggy is rate limiting requests (429). ${providerRetry
      ? "Swiggy supplied a retry delay."
      : "Swiggy did not supply a reset time."} This app pauses requests for ${Math.max(1, Math.ceil((retryAt - now) / 1000))} seconds; this does not guarantee the block will be lifted.`);
  }
}

type Connection = { client: Client; tools: Set<string> };
type Entry = { token: string; endpoint: string; ready: Promise<Connection>; users: number; idle?: NodeJS.Timeout };
type Limit = { until: number; provider: boolean; attempts: number };

// Keep protocol handshakes and tool discovery out of ordinary shopping turns.
// Cart contents are still fetched fresh; only the connection/tool list is reused.
export class SwiggyConnections {
  private entries = new Map<string, Entry>();
  private limits = new Map<string, Limit>();
  constructor(private fetcher: typeof fetch = fetch, private now = Date.now) {}

  check(sid: string) {
    const limit = this.limits.get(sid);
    if (limit && limit.until > this.now()) throw new SwiggyRateLimit(limit.until, limit.provider, this.now());
  }

  private throttle(sid: string, retryAfter: string | null) {
    const now = this.now();
    const seconds = retryAfter?.trim() && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) : NaN;
    const supplied = Number.isFinite(seconds) ? now + seconds * 1000 : retryAfter ? Date.parse(retryAfter) : NaN;
    const provider = Number.isFinite(supplied) && supplied > now;
    const attempts = (this.limits.get(sid)?.attempts ?? 0) + 1;
    const until = provider ? supplied : now + Math.min(60 * 2 ** Math.min(attempts - 1, 4), 900) * 1000;
    this.limits.set(sid, { until, provider, attempts });
    return new SwiggyRateLimit(until, provider, now);
  }

  private async open(sid: string, endpoint: string, token: string): Promise<Connection> {
    const client = new Client({ name: "vocal-store", version: "2.0.0" });
    const guardedFetch: typeof fetch = async (input, init) => {
      this.check(sid);
      const response = await this.fetcher(input, init);
      if (response.status === 429) throw this.throttle(sid, response.headers.get("retry-after"));
      return response;
    };
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch: guardedFetch,
      }), { timeout: 15000 });
      const { tools } = await client.listTools({}, { timeout: 15000 });
      return { client, tools: new Set(tools.map(t => t.name)) };
    } catch (error) {
      await client.close().catch(() => {});
      throw error;
    }
  }

  private async discard(sid: string, entry: Entry) {
    if (this.entries.get(sid) === entry) this.entries.delete(sid);
    clearTimeout(entry.idle);
    await entry.ready.then(c => c.client.close()).catch(() => {});
  }

  async run<T>(sid: string, endpoint: string, token: string, task: (connection: Connection) => Promise<T>): Promise<T> {
    this.check(sid);
    const previousLimit = this.limits.get(sid);
    let entry = this.entries.get(sid);
    if (entry && (entry.token !== token || entry.endpoint !== endpoint)) {
      await this.discard(sid, entry);
      entry = undefined;
    }
    if (!entry) {
      entry = { token, endpoint, ready: this.open(sid, endpoint, token), users: 0 };
      this.entries.set(sid, entry);
    }
    clearTimeout(entry.idle);
    entry.users++;
    try {
      const value = await task(await entry.ready);
      // A simultaneous request/notification may have just received a new 429.
      if (this.limits.get(sid) === previousLimit) this.limits.delete(sid);
      return value;
    } catch (error) {
      // The next explicit user request may reconnect, but never replay this task.
      await this.discard(sid, entry);
      throw error;
    } finally {
      entry.users--;
      if (!entry.users && this.entries.get(sid) === entry) {
        const current = entry;
        entry.idle = setTimeout(() => void this.discard(sid, current), 15 * 60_000);
        entry.idle.unref();
      }
    }
  }

  async close() {
    await Promise.all([...this.entries].map(([sid, entry]) => this.discard(sid, entry)));
  }

  async reset(sid: string) {
    const entry = this.entries.get(sid);
    if (entry) await this.discard(sid, entry);
    this.limits.delete(sid);
  }
}
