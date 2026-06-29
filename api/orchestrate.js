// /api/orchestrate.js
// Live multi-agent orchestration for Allica Bank's Campaign Effectiveness Engine.
// The Anthropic API key is read from the server environment and never reaches the browser.
//
// Two stages, called by the frontend:
//   POST { stage: "subagent", source: "<id>", scenario: "<id>" }  -> one source's analysis
//   POST { stage: "synthesize", outputs: [...] }                  -> the final report
//
// Model choice is deliberate and worth pointing out in the room:
//   - narrow extraction tasks (the 5 sub-agents) run on a fast, cheap model
//   - the judgment-heavy synthesis runs on a stronger model
// That mirrors the design principle: spend model capability only where there's real judgment.

const SUBAGENT_MODEL = "claude-haiku-4-5-20251001";
const SYNTH_MODEL = "claude-sonnet-4-6";
const API_URL = "https://api.anthropic.com/v1/messages";

// ---- sample data, clearly labelled as illustrative -------------------------
// Five live Allica campaigns, each source sees only its own slice.
const SCENARIOS = {
  q2_2026: {
    label: "Q2 2026 · 5 active campaigns",
    campaigns: ["Always-On Brand Search", "Established SME ABM", "Orange Bowler Brand", "Broker Co-Marketing", "Savings Rate Retargeting"],
    sources: {
      hubspot: {
        name: "HubSpot",
        what: "pipeline created and conversions, last-touch by default",
        data: {
          "Always-On Brand Search": { mqls: 412, sqls: 138, bra_applications: 61, pipeline_gbp: "2.9M", last_touch_conversions: "high" },
          "Established SME ABM": { mqls: 188, sqls: 96, bra_applications: 44, pipeline_gbp: "3.4M", last_touch_conversions: "medium" },
          "Orange Bowler Brand": { mqls: 70, sqls: 18, bra_applications: 9, pipeline_gbp: "0.6M", last_touch_conversions: "low" },
          "Broker Co-Marketing": { mqls: 144, sqls: 89, bra_applications: 52, pipeline_gbp: "3.1M", last_touch_conversions: "high" },
          "Savings Rate Retargeting": { mqls: 301, sqls: 64, bra_applications: 33, pipeline_gbp: "1.5M", last_touch_conversions: "very high (last click)" }
        }
      },
      hockeystack: {
        name: "HockeyStack",
        what: "multi-touch, account-level attribution across the full journey",
        data: {
          "Always-On Brand Search": { influenced_pipeline_pct: 34, role: "harvests existing demand", first_touch_share: "low", last_touch_share: "high" },
          "Established SME ABM": { influenced_pipeline_pct: 41, role: "creates and progresses demand", first_touch_share: "high", last_touch_share: "medium" },
          "Orange Bowler Brand": { influenced_pipeline_pct: 38, role: "creates demand others convert", first_touch_share: "very high", last_touch_share: "very low" },
          "Broker Co-Marketing": { influenced_pipeline_pct: 29, role: "trusted closing channel", first_touch_share: "medium", last_touch_share: "high" },
          "Savings Rate Retargeting": { influenced_pipeline_pct: 11, role: "claims credit near conversion, rarely originates", first_touch_share: "very low", last_touch_share: "very high" }
        }
      },
      adplatforms: {
        name: "Ad Platforms",
        what: "spend and efficiency from LinkedIn, Google and display",
        data: {
          "Always-On Brand Search": { spend_gbp: "118K", cpc_gbp: 3.1, ctr_pct: 6.4, note: "efficient but volume capped by search demand" },
          "Established SME ABM": { spend_gbp: "165K", cpc_gbp: 8.7, ctr_pct: 1.2, note: "expensive per click, high-value accounts" },
          "Orange Bowler Brand": { spend_gbp: "640K", cpm_gbp: 9.5, ctr_pct: 0.3, note: "brand buy, not a click channel" },
          "Broker Co-Marketing": { spend_gbp: "70K", cpc_gbp: 2.2, ctr_pct: 4.9, note: "lowest cost per qualified lead" },
          "Savings Rate Retargeting": { spend_gbp: "95K", cpc_gbp: 1.4, ctr_pct: 8.1, note: "cheap clicks, audience already in funnel" }
        }
      },
      webanalytics: {
        name: "Web & Brand Analytics",
        what: "sessions, impressions and branded-search lift from GA",
        data: {
          "Always-On Brand Search": { sessions: "61K", branded_search_dependency: "high", direct_traffic_lift: "low" },
          "Established SME ABM": { sessions: "22K", branded_search_dependency: "low", direct_traffic_lift: "medium" },
          "Orange Bowler Brand": { sessions: "180K", branded_search_dependency: "drives it", direct_traffic_lift: "high", branded_search_lift_pct: 47 },
          "Broker Co-Marketing": { sessions: "18K", branded_search_dependency: "low", direct_traffic_lift: "low" },
          "Savings Rate Retargeting": { sessions: "40K", branded_search_dependency: "n/a", direct_traffic_lift: "low" }
        }
      },
      signal: {
        name: "Signal · Passive Listening",
        what: "macro trends, seasonality and competitor moves outside the funnel",
        data: {
          macro: "BoE base rate held; SME savings-rate shopping elevated this quarter",
          seasonality: "Q2 commercial mortgage enquiries seasonally strong",
          competitor: "Two high-street banks further trimmed SME relationship coverage; share-of-voice gap widening in Allica's favour",
          brand: "Orange bowler hat unaided awareness still climbing; brand search volume up quarter on quarter"
        }
      }
    }
  }
};

async function callClaude({ model, system, user, maxTokens }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return { ok: false, error: "ANTHROPIC_API_KEY is not set on the server. Add it in Vercel → Settings → Environment Variables." };
  }
  try {
    const r = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens || 900,
        system,
        messages: [{ role: "user", content: user }]
      })
    });
    const j = await r.json();
    if (!r.ok) {
      return { ok: false, error: (j && j.error && j.error.message) || ("API error " + r.status) };
    }
    const text = (j.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

function parseJSON(text) {
  if (!text) return null;
  const clean = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  try { return JSON.parse(clean); } catch (_) {
    const a = clean.indexOf("{"), b = clean.lastIndexOf("}");
    if (a > -1 && b > a) { try { return JSON.parse(clean.slice(a, b + 1)); } catch (_) {} }
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (_) { body = {}; } }
  const { stage } = body || {};

  // -------------------- STAGE 1: a single sub-agent --------------------
  if (stage === "subagent") {
    const scenario = SCENARIOS[body.scenario] || SCENARIOS.q2_2026;
    const src = scenario.sources[body.source];
    if (!src) { res.status(400).json({ error: "unknown source" }); return; }

    const system = `You are the ${src.name} Analyst, one of five specialist sub-agents inside Allica Bank's Campaign Effectiveness orchestration system. Allica is a UK bank for established SMEs (5–250 employees); its growth team runs paid, ABM, brand, broker and retargeting motions. You can see ONLY the ${src.name} data (${src.what}). Stay strictly in your lane — do not invent data from other sources. Be sharp and specific. Respond with JSON only, no preamble, no markdown.`;

    const user = `Active campaigns: ${scenario.campaigns.join(", ")}.

Your ${src.name} data:
${JSON.stringify(src.data, null, 2)}

Return exactly this JSON shape:
{
  "source": "${src.name}",
  "headline": "the single most important thing THIS source reveals, one sentence",
  "per_campaign": [ { "campaign": "name", "read": "short specific read", "signal": "positive" | "neutral" | "negative" } ],
  "watch_out": "one caveat a human should keep in mind about this source's data"
}
For the Signal source which has no per-campaign data, return per_campaign as an empty array and put everything in headline and watch_out.`;

    const out = await callClaude({ model: SUBAGENT_MODEL, system, user, maxTokens: 700 });
    if (!out.ok) { res.status(200).json({ ok: false, source: src.name, error: out.error }); return; }
    const parsed = parseJSON(out.text);
    res.status(200).json({ ok: true, source: src.name, model: SUBAGENT_MODEL, analysis: parsed || { source: src.name, headline: out.text, per_campaign: [], watch_out: "" } });
    return;
  }

  // -------------------- STAGE 2: synthesis --------------------
  if (stage === "synthesize") {
    const scenario = SCENARIOS[body.scenario] || SCENARIOS.q2_2026;
    const outputs = body.outputs || [];

    const system = `You are the Campaign Effectiveness Engine, the orchestrator of Allica Bank's Growth measurement system. Five specialist sub-agents have each analysed one data source (HubSpot pipeline, HockeyStack multi-touch attribution, ad-platform spend, web/brand analytics, and passive market signal). Your job is to weigh them against each other and produce one decision-ready report for the VP of Growth.

Be opinionated and specific to Allica. Crucially, where sources disagree — for example a campaign that looks strong on last-touch conversions but weak on multi-touch attribution — say so explicitly and explain which signal you trust and why. That tension is the most valuable thing you produce. Respond with JSON only, no preamble, no markdown.`;

    const user = `Active campaigns: ${scenario.campaigns.join(", ")}.

The five sub-agent outputs:
${JSON.stringify(outputs, null, 2)}

Return exactly this JSON shape:
{
  "scorecard": [ { "campaign": "name", "score": 0-100, "verdict": "scale" | "hold" | "cut", "one_line": "why, in one line" } ],
  "reallocation": [ { "from": "campaign or channel", "to": "campaign or channel", "move": "what to shift, plain language", "rationale": "one line" } ],
  "headline_recommendation": "the single most important action for next quarter, one or two sentences",
  "tension_flagged": "the clearest place the sources disagreed, and how you resolved it"
}
Order the scorecard from highest to lowest score.`;

    const out = await callClaude({ model: SYNTH_MODEL, system, user, maxTokens: 1500 });
    if (!out.ok) { res.status(200).json({ ok: false, error: out.error }); return; }
    const parsed = parseJSON(out.text);
    if (!parsed) { res.status(200).json({ ok: false, error: "Could not parse synthesis output", raw: out.text }); return; }
    res.status(200).json({ ok: true, model: SYNTH_MODEL, report: parsed });
    return;
  }

  res.status(400).json({ error: "unknown stage" });
}
