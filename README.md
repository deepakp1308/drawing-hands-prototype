# Drawing Hands · Mailchimp in-product prototype

> _"Two hands draw each other into existence."_ — M.C. Escher, 1948

A clickable, browser-only prototype that places **Drawing Hands** — a visualization sub-agent — inside the Mailchimp **Reports** surface. Single static page, no backend, no API keys, no install.

**Live demo:** [https://deepakp1308.github.io/drawing-hands-prototype/](https://deepakp1308.github.io/drawing-hands-prototype/)

The full TypeScript backend (Express + Vercel AI SDK + Anthropic) lives in a separate private repo. This prototype runs the same orchestrator state machine, recommender rules, fixtures, and skill metadata — all client-side — so anyone with a browser can experience the workflow without spinning up Node.

## What you can do in the demo

The whole product surface looks like Mailchimp Reports — sidebar, top bar, tabs, stat strip, the works — with a Drawing Hands panel landed on the **Drawing Hands** tab.

Four scripted scenarios cover the load-bearing flows:

1. **Proactive nudge** — Drawing Hands auto-pushes a "channel mix shift" chart with a generated headline and an anchored callout. One click to pin to the dashboard slice that lives below the panel.
2. **Clarification** — Ask _"How did Q4 go by segment?"_; the Clarifier scores ambiguity along 7 axes and asks one multi-choice question (_"net or gross?"_) before building.
3. **NL edit** — On the previous chart's card, type _"make this a line over the 13 weeks of Q4, only email and SMS"_. Same VizCard, new version, version dropdown shows v1 + restore.
4. **Pin + share** — Auto-pin and open the share modal: tabs for Slack Block Kit, email HTML, SMS plain text, with a consent-gated send (disabled — preview only).

Type your own question into the chat too — the inferred-intent fallback returns one of seven canned VizSpecs (`compare`, `trend`, `decompose`, `rank`, `distribute`, `correlate`, `flag`).

## What's real (vs. faked) in this prototype

| Thing | In this prototype | In the production backend |
| --- | --- | --- |
| Vega-Lite chart rendering | ✅ Real (vega-embed) | ✅ Real (vega-embed + server-side `vega`) |
| Recommender (~30 rules) | ✅ Real, runs in browser per chart | ✅ Real, identical logic |
| State machine (profile → clarify → design → annotate → recommend → commit) | ✅ Real | ✅ Real |
| RFC 6902 JSON-Patch on NL edit | ✅ Real | ✅ Real |
| Persistence (charts + dashboard) | localStorage | File-backed (`data/charts/*.json`) |
| Eval scores in Behind-the-Scenes | Static (last run from production) | Live from CI |
| Designer / Clarifier / Editor / Annotator | Cached fixture replay | Real Anthropic Claude calls |

In other words: every UI flow you can click through is real; the LLM outputs are pre-recorded so the demo runs offline. Setting `DEMO_MODE=live` in the production backend swaps the fixtures for real model calls without changing any UI code.

## The Behind-the-Scenes panel

A `<details>` block under the Drawing Hands panel exposes five tabs — this is how you sell the rigor:

- **Trace** — every tool call and agent call from the last turn, with timings.
- **Spec** — the raw VizSpec JSON for the current chart, syntax-friendly.
- **Eval** — the most recent run summary (mean spec-similarity, recommender, per-case pass/fail).
- **Rules** — all ~30 Recommender rules grouped by category.
- **Skills** — the markdown skills the Designer loads on demand (`chart-selection`, `perceptual-rules`, `mailchimp-metrics`).

## Architecture (client-only port)

```
[Mailchimp shell]                   ← real Mailchimp design tokens, sidebar, topbar, tabs, stats
  └─ [Drawing Hands panel]          ← chat (left) + chart (right), Demo Mode toggle, Reset
       │
       ├─ runChatTurn(input, onEvent)   ← deterministic state machine in app.js
       │    profile → clarify? → design → annotate → recommend → commit
       │
       ├─ DH_FIXTURES                   ← scenarios, canned VizSpecs, clarifications, edit patches
       ├─ DH_RECOMMENDER                ← ~30 rules, identical to the TS source
       ├─ DH_SAMPLE_DATA                ← 16 inline campaign rows
       │
       └─ vega-embed                    ← real Vega-Lite render in #chartCanvas
[Pinboard]                          ← localStorage-backed dashboard slice below the panel
[Share modal]                       ← Slack Block Kit / email HTML / SMS — preview only
[Behind-the-Scenes]                 ← Trace / Spec / Eval / Rules / Skills
```

## Files

- [`index.html`](index.html) — the in-product Mailchimp shell + DH panel + Pinboard + BTS + footer.
- [`drawing-hands.css`](drawing-hands.css) — Mailchimp design tokens, app shell, panel chrome, share modal. ~700 lines, no framework.
- [`app.js`](app.js) — orchestrator state machine, persistence, share modal, BTS panel, scenario chips. ~600 lines, vanilla JS, no build step.
- [`fixtures.js`](fixtures.js) — the four scenarios, six canned VizSpecs (one per intent), clarification turn, edit patches, eval summary.
- [`recommender.js`](recommender.js) — the rules engine ported to JS (mark-by-data-type, encoding-effectiveness, axes, color-and-tone, accessibility, vega-lite-grammar).
- [`data.js`](data.js) — 16 sample MailChimp campaign rows inlined as JSON.

## Limitations of the static prototype

- The **Designer / Clarifier / Editor / Annotator are fixtures** — the production backend uses real Claude Sonnet + Haiku. Set `DEMO_MODE=live` there for the real thing.
- **Tabs other than Drawing Hands are inert** — the Reports surface is mocked for visual context.
- **No real share send** — by design (DH-D-006). The production system uses per-recipient signed links + audit + PII redaction.
- **No vision-LLM critic** — `critique_spec` and `revise_spec` are stubbed in production too (M3 work).

## Where the full source lives

The TypeScript M1 walking skeleton — Express server, real Vercel AI SDK / Anthropic agent calls, Vitest test suite, eval CI runner with 20 golden cases at 0.993 mean spec-similarity, decision logs, demo script — is in a private repo. Reach out if you'd like a tour.

## Naming

Named after **M.C. Escher, _Drawing Hands_ (1948)** — the lithograph of two hands drawing each other into existence. Fits the agent's job: data draws the chart, the chart reveals the data; the user shapes the agent's intent, the agent shapes the user's mental model. Self-referential, generative, hand-crafted.

## Disclaimer

This is an unofficial, personal portfolio prototype. The Mailchimp brand, design tokens, and product chrome are recreated for demonstration purposes only — this prototype is not affiliated with, endorsed by, or built for Intuit Mailchimp. The sample dataset is synthetic.

## License

MIT — see [LICENSE](LICENSE).
