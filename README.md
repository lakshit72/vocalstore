# Vocal Store

**Just say the word.** A voice-first grocery shopping prototype for everyday access in India.

Dictate through the Wispr Flow desktop app, hear product choices, and edit your basket. A single voice orb and three numbered products keep the main screen simple; the basket and settings open only when requested. Demo Store supports simulated checkout. Swiggy mode supports live browsing and real cart updates, without checkout.

## Start without keys

```bash
docker compose up --build
```

Open **http://localhost:3001**. No `.env` is required. The included Demo Assistant understands a bounded set of shopping commands and the sample catalog; it is not an LLM.

Or, with Node 22.12+ (Node 24 recommended):

```bash
npm ci
npm run dev
```

Open **http://localhost:5173**. Production: `npm run build && npm start`.

## Use Wispr Flow

1. Install and sign into the Wispr Flow desktop app separately.
2. Open Vocal Store. The dictation input receives focus automatically. Activate the orb or **Start spoken guidance** using Tab and Enter (or click) if your browser needs a user gesture to enable audio. **Alt+V** focuses the input again.
3. Use **your configured Wispr system shortcut** to dictate into the input.
4. After inserted text stops changing for **1.8 seconds**, it is sent automatically. The orb indicates ready, receiving text, processing, or speaking. It does not falsely claim microphone access. This is a text-settling heuristic, not a Wispr API completion signal.
5. Listen to the reply and dictate the next command. The input stays focused through the voice flow.

Automatic submission defaults to on. Legacy browser preferences are migrated once because an earlier error handler incorrectly persisted `autoSend: false`. Explicit settings changes made after this migration are preserved. A failed request pauses only that text; the next dictation still auto-submits. Hindi/IME composition completion restarts the submission timer even if the text itself didn't change.

Vocal Store does not capture microphone audio or control Wispr. Dictation is started/stopped through Wispr's shortcut. A standard webpage cannot activate the desktop application or guarantee entirely hands-free access. Wispr's MCP is a read-only notes connector, not used here.

Typing works too. Turn off auto-send in Preferences to avoid sending a partially typed sentence. Enter sends, Shift+Enter adds a line. **Do not dictate unrelated private text into the focused field with auto-send enabled.**

### Demo conversation

1. “Order milk and bread.”
2. “The second one.”
3. “Make the milk one litre.”
4. “Read my basket.”
5. “Checkout.”
6. “Yes, confirm.”
7. “My orders.”

Demo profile: Asha, Home at 12 Green Park, New Delhi. Seeded preference: two litres of Amul Taaza. Prices and stock are **sample values**, not live quotes. Delivery is ₹20 below ₹299 and free at/above ₹299.

## Accessibility

- Search and selection: “start search”, “search for bread”, “the second one”, “the cheapest one”.
- Basket: “remove bread”, “change milk to one”, “clear basket”, “read my basket”.
- Checkout: “checkout” reads the exact basket; only a subsequent explicit “yes, confirm” creates the demo order. Editing invalidates confirmation.
- Speech: “repeat”, “speak slower”, “stop”.
- Display: “larger text”, “high contrast”.
- Navigation: “next”, “previous”, “go back”, “show my basket”, “open settings”, “help”, “my orders”, “switch to demo”, “switch to Swiggy”, “connect Swiggy”.
- **Alt+V** focuses dictation; **Alt+R** repeats the last reply; **Escape** stops audio and clears unsent input.
- Screen-reader users can disable spoken replies in Preferences or with the top-bar mute button. Replies are also exposed through an ARIA status region. Initial setup still requires a keyboard/screen reader or pointer.
- Reduced motion and increased contrast OS preferences are supported.
- Speech output uses installed browser/OS voices; availability varies. There is no guaranteed native voice for every language.

### Languages

Spoken input now takes precedence over a previously selected reply language. The response boundary removes technical IDs and excessive decimal precision before translation, protects shopping quantities, and requests natural native-script phrasing. If translation fails, the factual English reply is preserved and the model-service error is shown.

Voice settings also support “smaller text”, “normal contrast”, “normal speed”, “enable auto send” and “disable auto send”. Automatic sending must remain on for hands-free submission. For a longer live basket, say “read entire basket”.

After pointer interactions with non-editable controls, or returning to the app, the dictation field regains focus. Keyboard navigation and editable settings retain their focus. Paste-based dictation received outside an editable field is routed into the composer. Wispr still controls insertion: this cannot capture dictation directed to another application or browser chrome.

On a Mac running the backend, speech uses the built-in macOS `say` engine, including Lekha for Hindi. `/api/speech` produces a temporary WAV locally, sends it to the browser for playback, and deletes the temporary file. Text is passed over stdin, never a shell command. Stop cancels playback and stale audio cannot restart after an interruption. No speech API, key, extra package or downloaded model is required.

The configured LLM detects the dictated language (including Hinglish), normalizes both shopping and navigation requests, and translates replies back. Say **“speak Hindi”**, **“speak Tamil”**, or **“speak English”**, or choose a fixed reply language in Settings. Short navigation commands preserve the current language.

English and Hindi interface labels are bundled; additional interface languages are generated and cached through the LLM. Indian-language replies request native scripts. Prices and quantities are protected with placeholders and validated before the translation is used. If translation fails, the app explicitly reports an English fallback instead of presenting it as the requested language. Product/brand names remain recognizable and catalog names are displayed as supplied by the provider.

Verified with the configured local model: English shopping, Hindi basket navigation and quantity correction, Hindi replies, and Tamil interface/replies. Model translation quality still varies; this is not a claim that every supported language has been verified.

When native Mac speech is unavailable (including Docker/Linux deployments), browser speech synthesis chooses a matching installed voice. This Mac exposes voices for English, Hindi, Tamil, Telugu, Bengali, and Kannada. Other devices may differ. If a matching voice isn't installed, the app displays a message instead of reading that language with an unrelated voice. A screen reader remains an alternative. An iPhone connected to this Mac receives audio generated on the Mac; a standalone deployment uses the browser fallback. Browsers may require tapping the orb once to permit audio playback.

Without an LLM, English demo shopping works. Multilingual understanding and translated replies require a configured model.

## Optional LLM

Copy `.env.example` to `.env`. Secrets stay on the server.

Use **LM Studio locally** and **Groq in deployment** by setting these variables independently in each environment. `LLM_PROVIDER` selects one provider; the app does not silently switch providers on failure. Restart the backend after editing `.env`. Docker Compose reads these same variables from its deployment environment or `.env`.

### Groq

```dotenv
LLM_PROVIDER=groq
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_MODEL=openai/gpt-oss-120b
LLM_API_KEY=your-key
```

The model must be available to your account. Free-tier request and token limits apply. The backend requests validated JSON intents; prices, stock, basket mutations, and order confirmation are handled by code. Confirmation cannot be delegated to the model.

### LM Studio

Start its local server, load an instruction-following model, and set its exact model identifier:

```dotenv
LLM_PROVIDER=lmstudio
LLM_BASE_URL=http://127.0.0.1:1234/v1
LLM_MODEL=your-loaded-model-id
```

Replace the example model identifier; placeholders are rejected. Match the port to LM Studio's Developer screen—it may be **1235**, rather than the example **1234**. `lms server status` shows the actual port, and `lms ps` shows loaded models. `GET /v1/models` on that server lists available model identifiers. An open LM Studio app alone does not confirm that the configured API endpoint and model are ready.

When the app runs in Docker Desktop on macOS, use `http://host.docker.internal:1234/v1`. Configure LM Studio to accept the connection from Docker. LM Studio runs separately on the host, not in this Compose stack. If your local server requires authentication, set `LLM_API_KEY`.

Other OpenAI-compatible endpoints can use `LLM_PROVIDER=compatible` with the corresponding base URL, model, and optional key.

LM Studio requests allow 120 seconds by default (hosted models: 30 seconds).
Set `LLM_TIMEOUT_MS` to customize this, up to 120000 milliseconds.
The conversational endpoint may make sequential interpretation and translation calls; its browser request limit is 300 seconds. Most basic English commands run immediately without a model call. Initial generation of another language's interface labels takes longer and is cached.
LM Studio calls use schema-constrained JSON and `reasoning_effort: "none"` so
reasoning-capable models return the shopping result rather than spending the
output budget on thinking. For a responsive voice demo, preload the local model
or choose a smaller model if responses are slow.

## Optional Swiggy Instamart

The app implements OAuth PKCE with dynamic client registration and a server-side MCP client for **live product search and cart updates** at `https://mcp.swiggy.com/im`.

1. Set `SWIGGY_REDIRECT_URI` to the app's callback URL:
   - Development: `http://localhost:5173/api/swiggy/callback`
   - Docker: `http://localhost:3001/api/swiggy/callback`
2. Select **Instamart → Connect Swiggy**, or dictate **“connect Swiggy”**.
3. Complete the phone/OTP flow on Swiggy's site.
4. After returning, Instamart is selected and the app requests saved delivery addresses. If more than one exists, choose by name or number.
5. Say **“search for milk”**. Three real variants are shown and read aloud; “next”/“previous” navigate results.
6. Say **“the second one”** to add it to your real Swiggy cart. Say **“show my basket”**, **“change [product name] to two”**, or **“remove [product name]”**.

Follow-ups use the current search: **“show something in stock”** filters the returned variants and rechecks the same query if none are available. It never searches Swiggy for that sentence or substitutes a different product category. **“show cheaper options”**, **“show all results”**, and **“search again”** retain the product query and delivery address. Filters survive basket/settings navigation and session reloads. A new named product search clears them.

The interpreter receives the current query, displayed options, filters and recent conversation. Partial product references are matched against displayed variants; ambiguous matches prompt for an option number. Existing sessions affected by the old follow-up-as-search bug recover their last valid search from saved turn snapshots, without rolling back their basket.

Live cart selection also checks the **original utterance** against exact product IDs and pack descriptions, rather than relying on its English translation. For example, “50 g दो वाली” selects the `50 g x 2` variant with one cart unit; “दो पैकेट 50 ग्राम वाले” selects two units of the single `50 g` variant. Explicit pack constraints are checked independently of model output. A pack clarification is remembered for the next turn, and an unresolved add request does not launch another product search.

Removal compares each requested line before and after Swiggy's update, reporting removed and retained quantities separately. English/Hindi removal status uses deterministic wording so translation cannot turn partial success into “nothing removed.” Swiggy may return a `FREEBIE_` gift line again even after it is omitted; the exposed API has no separate gift-removal control. Such items remain visible and are explicitly reported as retained.

Swiggy may require your exact callback to be allowlisted. Official public documentation conflicts about self-serve versus approved access; successful integration requires testing with your account. See [authentication](https://mcp.swiggy.com/builders/docs/start/authenticate.md) and [builder access](https://mcp.swiggy.com/builders/docs/operate/access.md).

With one saved address the app uses and announces it; with multiple addresses it asks for a selection before searching. “Change address” opens the picker. OAuth credentials and pending login state are encrypted at rest under the private data directory and survive backend restarts. A developer can optionally supply a server-side `SWIGGY_ACCESS_TOKEN`; this uses the same developer account for this local demo and must not be used for a public multi-user deployment.

**Live checkout and payment are not enabled.** Adding a product changes the actual Swiggy cart, not the demo basket. The app fetches the current live cart first, preserves existing lines, sends both SKU and variant IDs, and uses Swiggy's returned totals. If the basket address differs or is unknown, it remembers the requested product and quantity and asks for an address. Choosing one explicitly authorizes using that address for the existing basket; the app rechecks the exact SKU there and resumes the add once. Unavailable variants are not silently substituted. Say “cancel” to discard the pending add. Uncertain mutation failures aren't automatically retried; ask to read the live basket first.

### Simulated completion and repeat purchases

“Complete my order” (including the Hindi requests to order everything in the cart) completes a **local simulation**, not a real Swiggy order. In Instamart mode it reads the current basket and saved delivery address, calls Swiggy's dedicated `clear_cart` tool, and saves a local history snapshot only after Swiggy verifies the clear or a readback confirms an empty basket. This **empties the real Swiggy basket** but never places an order, takes payment or schedules delivery. If clearing fails or items remain, no success animation is shown.

Swiggy connections and tool discovery are reused per browser session, with idle connections closed after 15 minutes. Cart contents are always read fresh. On HTTP 429, the app honors `Retry-After`; without that header it applies a local cooldown starting at 60 seconds and increasing to 15 minutes on consecutive failures. This cooldown is not Swiggy's reset time, and requests are never automatically retried. [Swiggy documents per-user and aggregate gateway caps](https://mcp.swiggy.com/builders/docs/operate/rate-limits.md) without publishing their windows. For a prolonged block with no retry header, contact builders@swiggy.in with the endpoint, UTC timestamp and HTTP status; never send access tokens.

Completion shows an animated confirmation with the address, then returns to a fresh home screen. “My orders” shows saved items, quantities, totals and addresses. The last 50 simulated orders persist with the browser session in `DATA_DIR`; keep that directory/Compose volume to retain them across server restarts.

For a generic request such as “I need milk” or “मुझे दूध चाहिए”, the app offers the most recent matching item from that store's saved simulations and asks before adding it. “Yes” rechecks the exact live SKU and availability before adding the remembered quantity. “No” opens a fresh search; naming another brand or product uses normal search. Demo and Instamart history do not supply suggestions to each other. Product-specific requests bypass the generic suggestion.

Browser integration checks for the animation, automatic home return, reload persistence, acceptance and rejection are in `scripts/check-order-ui.ts` (optional external Playwright installation).

Demo and live products are never mixed. Selecting Instamart while disconnected shows the connection step, not sample products. OAuth registration against the real endpoint has been checked; end-to-end live listing/cart verification requires the user's phone/OTP login and serviceable address. Contract tests use fixtures rather than placing real orders.

## Storage and privacy

Browser sessions use an HTTP-only, same-site cookie. Demo baskets, messages, idempotency results, and orders are stored in private JSON files under `DATA_DIR` (`./data` by default), written atomically. Docker uses a named volume. Do not commit that directory.

Wispr handles audio under its own service terms. Configured LLMs receive request text, recent conversation, and sample shopping context. The app itself stores no audio. This is a local hackathon prototype, not a production identity, medical, or payment system.

## Checks

```bash
npm test
npm run build
```

Tests cover purchase-history defaults, page-scoped voice selection, navigation, Hindi correction intent, quantity changes, exact demo totals, confirmation gating, and duplicate confirmations. Swiggy contract tests cover variant IDs, preserving existing cart lines, absolute quantity updates, address mismatch rejection, stock limits, and authoritative totals. The API serializes per-session changes and deduplicates retried request IDs.

### Before recording

- Verify your real Wispr shortcut inserts text and auto-send behaves correctly.
- Verify spoken audio in the browser you plan to record.
- Run the full demo conversation and check quantities/prices.
- Demonstrate a correction and a voice-only selection.
- Keep Demo Store versus live Swiggy search clearly identified.
- Verify `docker compose up --build` on a machine with Docker installed.

## Stack

React + TypeScript + Vite, Express, replaceable OpenAI-compatible LLM adapter, official MCP TypeScript SDK, native macOS speech with browser speech synthesis fallback. Illustrations are local SVGs; Google Fonts is optional and falls back to system fonts.
