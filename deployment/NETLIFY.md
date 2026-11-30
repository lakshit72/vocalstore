# Free deployment: Netlify + Render + Supabase

This setup uses three free accounts:

| Service | Runs | Environment variables |
| --- | --- | --- |
| Netlify Free | Frontend and same-origin `/api` proxy | `API_ORIGIN` (public Render URL), `NODE_VERSION=24` |
| Render Free | Node/Express backend, Groq and Swiggy integration | All values in `render.env.example` |
| Supabase Free | Persistent sessions, order history and encrypted OAuth credentials | Run `supabase.sql`; use its backend key only on Render |

Use your existing Groq key, or create one at <https://console.groq.com/keys>. Keep usage within Groq's free limits. LM Studio on your computer is not used by this deployment.

## 1. Create the database

1. Create a **Free** project at <https://supabase.com/dashboard>.
2. Open **SQL Editor**, paste `deployment/supabase.sql` (or the kit's `supabase.sql`) and run it.
3. Find your project URL and backend API key under the project's API settings:
   - `SUPABASE_URL`: `https://YOUR_PROJECT.supabase.co`
   - `SUPABASE_SERVICE_ROLE_KEY`: a **secret** key (`sb_secret_...`) or the legacy **service_role** key.
   - Do not use the publishable/anon key for this backend table.
4. Generate an encryption key locally:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Save that output as `CREDENTIALS_KEY` on Render. Keep the same value across redeploys; it decrypts saved Swiggy connections.

The SQL enables row-level security and grants access only to the backend service role. The browser never connects directly to this table.

## 2. Deploy the backend on Render Free

First push the updated source, including `server/`, `shared/`, `src/`, `package-lock.json` and the deployment files, to your GitHub repository.

1. Open <https://dashboard.render.com/> → **New → Web Service**.
2. Connect your repository and branch.
3. Choose these settings:

   | Setting | Value |
   | --- | --- |
   | Language/runtime | Node |
   | Root directory | Leave blank |
   | Build command | `npm ci --include=dev && npm run build` |
   | Start command | `npm start` |
   | Instance type | **Free** |
   | Health check path | `/api/health` |

4. Add the following environment variables:

   ```dotenv
   NODE_VERSION=24
   NODE_ENV=production
   STORAGE_BACKEND=supabase
   LLM_PROVIDER=groq
   LLM_BASE_URL=https://api.groq.com/openai/v1
   LLM_MODEL=openai/gpt-oss-120b
   LLM_TIMEOUT_MS=20000
   LLM_API_KEY=YOUR_GROQ_KEY
   SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=YOUR_BACKEND_SUPABASE_KEY
   CREDENTIALS_KEY=YOUR_GENERATED_64_CHARACTER_HEX_KEY
   ```

   Set values without surrounding quotes. Render supplies `PORT`; leave it unset. Leave `SWIGGY_ACCESS_TOKEN` unset so each visitor connects their own account.

5. Deploy. Copy the service URL, such as `https://vocal-store-api-abcd.onrender.com`.
6. Open `https://YOUR_RENDER_SERVICE.onrender.com/api/health`. Expect `{"ok":true}`.

After creating the Netlify site in the next step, add its URL to Render as described in step 4 below.

`render.yaml` is also included for **New → Blueprint** deployments. It declares the Free plan and prompts for your secret values and Netlify URL. Manual Web Service setup above is simplest if you do not have a Netlify URL yet.

## 3. Deploy the frontend on Netlify

### Option A: Git deployment

1. Open <https://app.netlify.com/> → **Add new project → Import an existing project**.
2. Connect the same repository and branch.
3. `netlify.toml` provides:
   - Build command: **`npm run build:netlify`**
   - Publish directory: **`dist`**
   - Node version: **24**
4. In **Project configuration → Environment variables**, add:

   ```dotenv
   API_ORIGIN=https://YOUR_RENDER_SERVICE.onrender.com
   ```

   This must be an HTTPS origin only: no `/api`, path or query. It is a public URL, not a secret. Include it in the **Builds** scope if Netlify offers scope selection.
5. Deploy and copy your final URL, e.g. `https://YOUR_SITE.netlify.app`.

The build writes `dist/_redirects` with the backend proxy **before** the SPA fallback. Do not put Groq, Supabase or encryption keys on Netlify, or name them `VITE_*`.

### Option B: Upload build files

From the source directory:

```sh
npm ci
API_ORIGIN=https://YOUR_RENDER_SERVICE.onrender.com npm run package:netlify
```

Output:

- `artifacts/vocal-store-netlify.zip`: deployment kit.
- `artifacts/netlify/frontend/`: the actual frontend to upload.

Drag **only the `frontend` folder** to <https://app.netlify.com/drop>. The folder contains `index.html`, `assets`, `_headers` and `_redirects`.

**If using the supplied template kit:** replace `https://replace-with-your-backend.onrender.com` in `frontend/_redirects` with your real Render URL before uploading. No other frontend files need editing.

Manual uploads do not run builds or substitute environment variables. Setting `API_ORIGIN` in Netlify's dashboard will not change an already-uploaded `_redirects`; edit/re-upload it, or use Git deployment.

## 4. Connect your Netlify URL to the backend and Swiggy

On **Render → your service → Environment**, add:

```dotenv
PUBLIC_ORIGIN=https://YOUR_SITE.netlify.app
SWIGGY_REDIRECT_URI=https://YOUR_SITE.netlify.app/api/swiggy/callback
```

Save/redeploy. Use the exact canonical site URL; `PUBLIC_ORIGIN` has no path. If you rename the site or add a custom domain, update both values.

Register/allow that exact `SWIGGY_REDIRECT_URI` in your Swiggy builder setup. OAuth availability still depends on your Swiggy account's builder access. Sign in through the **Netlify app**, so the callback uses the same browser session.

The frontend makes requests to its own `/api` path. Netlify proxies these to Render; session cookies stay on the Netlify domain. `PUBLIC_ORIGIN` lets the backend accept those proxied browser requests.

## 5. Check the deployment

1. Open `https://YOUR_SITE.netlify.app/api/health` → JSON `{"ok":true}`, not the HTML app.
2. Open `https://YOUR_SITE.netlify.app/api/state` → JSON containing the app state. This also checks access to Supabase.
3. Open the app, ask for milk, change the language, view the basket and history.
4. Connect Swiggy. Its callback must return to the same Netlify site.
5. Reload the page and restart the Render service. The same browser session should retain its history and login because records live in Supabase.

The deployed site has its own browser sessions. Your laptop's existing `data/` directory is not included in the build or uploaded.

## How long requests and restarts are handled

- Conversation POSTs return a request-status URL immediately. The frontend checks that URL with GETs while the backend works, avoiding Netlify's **26-second proxy timeout**.
- Requests are journaled to persistent storage before execution, and duplicate request IDs share their result. A request interrupted by a server restart is not automatically replayed; the app asks you to check the basket.
- This configuration is for **one Render backend instance**. The app's session queue and MCP connections run in that process.
- Browser speech synthesis supplies voices on Linux hosting; install/enable the appropriate device voice for Hindi or other languages.

## Free-tier limits

Checked against provider documentation on 30 November 2026:

- **Render Free** sleeps after 15 minutes idle; waking can take about a minute. The frontend retries initial read requests while it wakes. Open the backend `/api/health` before a live demo. Render provides 750 free instance-hours per workspace/month.
- **Supabase Free** includes 500 MB database storage and can pause after a week of inactivity; unpause the project in its dashboard if needed.
- **Netlify Free** currently has a 300-credit limit; production deploys, requests and bandwidth consume credits.
- **Groq** has model-specific free rate limits. A rate-limit response is not fixed by rebuilding the frontend.

Stay on the Free plans and within their quotas. The setup does not require purchasing a domain or persistent disk. It does not provide always-on availability.

Sources: [Netlify pricing](https://www.netlify.com/pricing/), [Netlify proxy limits](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/), [Render Free](https://render.com/docs/free), [Supabase pricing](https://supabase.com/pricing).
