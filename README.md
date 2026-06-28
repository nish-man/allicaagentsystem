# Campaign Effectiveness Engine — Allica Bank demo

A live multi-agent orchestration. A recommendation engine (super agent) dispatches five
source sub-agents in parallel, then synthesises their reads into one report: a scorecard,
a budget reallocation, and an explicit flag wherever the sources disagree.

The reasoning runs live on every click. The five source datasets are illustrative sample
data for established-SME campaigns; the agent reasoning and synthesis are real model calls.

## How it's wired

- `index.html` — the frontend (no secrets, safe to be public)
- `api/orchestrate.js` — a Vercel serverless function that holds your Anthropic API key
  server-side and makes the real model calls. The key never reaches the browser.

Model choice is deliberate: the five narrow sub-agents run on a fast, cheap model in
parallel; the judgment-heavy synthesis runs on a stronger model. Spend capability only
where there's real judgment.

## Deploy in ~5 minutes

You need a free Vercel account and an Anthropic API key.

### Option A — drag and drop (no GitHub)
1. Go to vercel.com → Add New → Project.
2. Drag this whole folder into the import box (or zip it first and upload).
3. Before deploying, open **Environment Variables** and add:
   - Name: `ANTHROPIC_API_KEY`
   - Value: your key (starts with `sk-ant-...`)
4. Click **Deploy**. You'll get a `https://<name>.vercel.app` link. Send that to Prajval.

### Option B — via GitHub
1. Create a new GitHub repo and push this folder to it.
2. In Vercel: Add New → Project → import that repo.
3. Add the `ANTHROPIC_API_KEY` environment variable as above.
4. Deploy. Every push redeploys automatically.

## If a run shows an error

The UI surfaces the real API error. The two common ones:
- **API key not set** → add `ANTHROPIC_API_KEY` in Vercel → Settings → Environment
  Variables, then redeploy (env changes need a fresh deploy).
- **model not found** → open `api/orchestrate.js`, adjust `SUBAGENT_MODEL` / `SYNTH_MODEL`
  at the top to a model string your key has access to, redeploy.

## Cost

Each run = 5 fast sub-agent calls + 1 synthesis call. Pennies per run. Prajval clicking
it a handful of times is negligible. There's no public traffic risk for an interview link.

## Test it yourself first

Always run it once on your own deployed link before sending it on, so you see the live
output and catch any model-string or key issue before Prajval does.
