/* Drawing Hands fixtures — canned outputs for the 4 demo scenarios.
 *
 * In the production system these come from real Anthropic Claude calls; in
 * this static prototype they are deterministic so the demo always works.
 */

(function () {
  /* ---------- Reference VizSpecs (5 chart families) ---------- */

  const PROACTIVE = {
    intent: "decompose",
    headline: "Email drove 73% of segment revenue; SMS led only in Lapsed",
    annotations: [
      { type: "callout", anchor: { Audience: "Lapsed Customers" }, text: "SMS overtakes email here", tone: "warning" },
    ],
    highlights: [{ kind: "trend-change", reason: "channel mix shift" }],
    refresh: "static",
    version: 1,
    data: { ref: "csv://sample-mailchimp-campaigns" },
    transform: [
      { calculate: "indexof(lower(datum['Campaign Name']), 'sms') >= 0 ? 'SMS' : indexof(lower(datum['Campaign Name']), 'cart') >= 0 ? 'Automation' : 'Email'", as: "channel" },
      { aggregate: [{ op: "sum", field: "Revenue", as: "total_revenue" }], groupby: ["Audience", "channel"] },
    ],
    mark: "bar",
    encoding: {
      x: { field: "Audience", type: "nominal", sort: "-y", axis: { labelAngle: -20 }, title: "Audience segment" },
      y: { field: "total_revenue", type: "quantitative", stack: "zero", axis: { format: "$,.0f" }, title: "Revenue" },
      color: {
        field: "channel", type: "nominal",
        scale: { domain: ["Email", "SMS", "Automation"], range: ["#007C89", "#FFE01B", "#00B9A6"] },
        title: "Channel",
      },
      tooltip: [
        { field: "Audience", type: "nominal" },
        { field: "channel", type: "nominal" },
        { field: "total_revenue", type: "quantitative", format: "$,.0f" },
      ],
    },
  };

  const CLARIFY_Q4 = JSON.parse(JSON.stringify(PROACTIVE));
  CLARIFY_Q4.headline = "Q4 net revenue by audience segment, decomposed by channel";
  CLARIFY_Q4.annotations = [
    { type: "callout", anchor: { Audience: "VIP Customers" }, text: "VIPs over-index on email", tone: "success" },
  ];

  const COMPARE_REVENUE = {
    intent: "compare",
    headline: "VIP Customers drove the most revenue this period",
    annotations: [],
    highlights: [{ kind: "max", field: "Revenue" }],
    version: 1,
    data: { ref: "csv://sample-mailchimp-campaigns" },
    transform: [
      { aggregate: [{ op: "sum", field: "Revenue", as: "total_revenue" }], groupby: ["Audience"] },
    ],
    mark: "bar",
    encoding: {
      x: { field: "Audience", type: "nominal", sort: "-y", axis: { labelAngle: -20 } },
      y: { field: "total_revenue", type: "quantitative", axis: { format: "$,.0f" }, title: "Total revenue" },
      color: { value: "#007C89" },
      tooltip: [
        { field: "Audience", type: "nominal" },
        { field: "total_revenue", type: "quantitative", format: "$,.0f" },
      ],
    },
  };

  const TREND_OPEN_RATE = {
    intent: "trend",
    headline: "Open rate held steady; click rate dipped on April newsletters",
    annotations: [
      { type: "callout", anchor: { "Send Date": "2026-04-15" }, text: "Newsletter April open rate dropped", tone: "warning" },
    ],
    highlights: [{ kind: "trend-change", field: "Open Rate" }],
    version: 1,
    data: { ref: "csv://sample-mailchimp-campaigns" },
    mark: { type: "line", point: true, interpolate: "monotone" },
    encoding: {
      x: { field: "Send Date", type: "temporal", axis: { format: "%b %d", tickCount: 6 }, title: "Send date" },
      y: { field: "Open Rate", type: "quantitative", axis: { format: ".0%" }, title: "Open rate" },
      color: { value: "#007C89" },
      tooltip: [
        { field: "Campaign Name", type: "nominal" },
        { field: "Send Date", type: "temporal", format: "%b %d" },
        { field: "Open Rate", type: "quantitative", format: ".0%" },
      ],
    },
  };

  const RANK_TOP_CAMPAIGNS = {
    intent: "rank",
    headline: "Top 5 campaigns by revenue — VIP Early Access leads",
    annotations: [],
    highlights: [{ kind: "max", field: "Revenue" }],
    version: 1,
    data: { ref: "csv://sample-mailchimp-campaigns" },
    transform: [
      { window: [{ op: "rank", as: "rank" }], sort: [{ field: "Revenue", order: "descending" }] },
      { filter: "datum.rank <= 5" },
    ],
    mark: "bar",
    encoding: {
      y: { field: "Campaign Name", type: "nominal", sort: "-x", title: "Campaign" },
      x: { field: "Revenue", type: "quantitative", axis: { format: "$,.0f" }, title: "Revenue" },
      color: { value: "#007C89" },
      tooltip: [
        { field: "Campaign Name", type: "nominal" },
        { field: "Revenue", type: "quantitative", format: "$,.0f" },
      ],
    },
  };

  const DISTRIBUTE_REVENUE = {
    intent: "distribute",
    headline: "Revenue mix by audience — VIPs lead but the long tail matters",
    annotations: [],
    highlights: [],
    version: 1,
    data: { ref: "csv://sample-mailchimp-campaigns" },
    transform: [
      { aggregate: [{ op: "sum", field: "Revenue", as: "total_revenue" }], groupby: ["Audience"] },
    ],
    mark: "bar",
    encoding: {
      y: { field: "Audience", type: "nominal", sort: "-x", title: "Audience" },
      x: { field: "total_revenue", type: "quantitative", axis: { format: "$,.0f" }, title: "Revenue" },
      color: { value: "#00B9A6" },
      tooltip: [
        { field: "Audience", type: "nominal" },
        { field: "total_revenue", type: "quantitative", format: "$,.0f" },
      ],
    },
  };

  const FLAG_LOW_OPEN_RATE = {
    intent: "flag",
    headline: "Two newsletters fell below 25% open rate",
    annotations: [
      { type: "callout", anchor: { "Send Date": "2026-04-15" }, text: "Newsletter April underperformed", tone: "warning" },
    ],
    highlights: [{ kind: "anomaly" }],
    version: 1,
    data: { ref: "csv://sample-mailchimp-campaigns" },
    mark: { type: "line", point: true },
    encoding: {
      x: { field: "Send Date", type: "temporal", axis: { format: "%b %d" }, title: "Send date" },
      y: { field: "Open Rate", type: "quantitative", axis: { format: ".0%" }, title: "Open rate" },
      color: { value: "#FF6B47" },
      tooltip: [
        { field: "Campaign Name", type: "nominal" },
        { field: "Open Rate", type: "quantitative", format: ".0%" },
      ],
    },
  };

  function fallbackByIntent(intent) {
    switch (intent) {
      case "trend": return JSON.parse(JSON.stringify(TREND_OPEN_RATE));
      case "rank": return JSON.parse(JSON.stringify(RANK_TOP_CAMPAIGNS));
      case "decompose": return JSON.parse(JSON.stringify(CLARIFY_Q4));
      case "distribute": return JSON.parse(JSON.stringify(DISTRIBUTE_REVENUE));
      case "flag": return JSON.parse(JSON.stringify(FLAG_LOW_OPEN_RATE));
      case "compare":
      default: return JSON.parse(JSON.stringify(COMPARE_REVENUE));
    }
  }

  function fixtureSpec(scenarioId, intent) {
    if (scenarioId === "proactive-nudge") return JSON.parse(JSON.stringify(PROACTIVE));
    if (scenarioId === "clarify-q4") return JSON.parse(JSON.stringify(CLARIFY_Q4));
    return fallbackByIntent(intent);
  }

  function fixtureClarification(scenarioId) {
    if (scenarioId === "clarify-q4") {
      return {
        clarified: false,
        questions: [
          {
            axis: "metric-definition",
            question: "Quick check — net or gross revenue?",
            options: [
              { id: "net", label: "Net (your default)" },
              { id: "gross", label: "Gross" },
            ],
            whyAsking: "The numbers differ by ~12% in this dataset.",
          },
        ],
      };
    }
    return { clarified: true, questions: [] };
  }

  /* Edit patches: NL → JSON-Patch (RFC 6902) on the current spec. */
  function fixturePatch(scenarioId, nlEdit) {
    const lower = (nlEdit || "").toLowerCase();
    if (scenarioId === "nl-edit-trend" || (lower.includes("line") && lower.includes("week"))) {
      return [
        { op: "replace", path: "/intent", value: "trend" },
        { op: "replace", path: "/mark", value: { type: "line", point: true, interpolate: "monotone" } },
        {
          op: "replace", path: "/transform",
          value: [
            { calculate: "indexof(lower(datum['Campaign Name']), 'sms') >= 0 ? 'SMS' : indexof(lower(datum['Campaign Name']), 'cart') >= 0 ? 'Automation' : 'Email'", as: "channel" },
            { filter: "datum.channel === 'Email' || datum.channel === 'SMS'" },
          ],
        },
        {
          op: "replace", path: "/encoding",
          value: {
            x: { field: "Send Date", type: "temporal", timeUnit: "yearweek", axis: { format: "%b %d", title: "Week" } },
            y: { field: "Revenue", type: "quantitative", aggregate: "sum", axis: { format: "$,.0f", title: "Revenue" } },
            color: {
              field: "channel", type: "nominal",
              scale: { domain: ["Email", "SMS"], range: ["#007C89", "#FFE01B"] },
              title: "Channel",
            },
            tooltip: [
              { field: "channel", type: "nominal" },
              { field: "Send Date", type: "temporal", format: "%b %d" },
              { field: "Revenue", type: "quantitative", aggregate: "sum", format: "$,.0f" },
            ],
          },
        },
        { op: "replace", path: "/headline", value: "Email and SMS revenue tracked closely through Q4" },
        { op: "replace", path: "/annotations", value: [] },
      ];
    }
    if (lower.includes("line")) {
      return [
        { op: "replace", path: "/intent", value: "trend" },
        { op: "replace", path: "/mark", value: { type: "line", point: true } },
      ];
    }
    if (lower.includes("area")) {
      return [{ op: "replace", path: "/mark", value: { type: "area", interpolate: "monotone" } }];
    }
    if (lower.includes("bar")) {
      return [{ op: "replace", path: "/mark", value: "bar" }];
    }
    return [];
  }

  /* Apply RFC 6902 JSON-Patch (subset: replace, add, remove). */
  function applyPatch(doc, patch) {
    const out = JSON.parse(JSON.stringify(doc));
    for (const op of patch) {
      const path = op.path.split("/").slice(1).map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
      const last = path.pop();
      let parent = out;
      for (const key of path) {
        if (parent[key] === undefined) parent[key] = {};
        parent = parent[key];
      }
      if (op.op === "replace" || op.op === "add") {
        parent[last] = op.value;
      } else if (op.op === "remove") {
        delete parent[last];
      }
    }
    return out;
  }

  /* The 4 curated scenarios. */
  const SCENARIOS = [
    {
      id: "proactive-nudge",
      label: "1 — Proactive nudge",
      description: "Drawing Hands notices a channel-mix shift and pushes the chart unprompted.",
      agentOpener: "Heads-up — email's revenue share is shifting and SMS just overtook for Lapsed customers this week. Want a chart?",
      intent: "decompose",
      proactive: true,
    },
    {
      id: "clarify-q4",
      label: "2 — How did Q4 go by segment?",
      description: "Underspecified question; agent asks one clarifying question before building.",
      userInput: "How did Q4 go by segment?",
      agentOpener: "Sure — building a segment view of Q4. One quick check.",
      intent: "decompose",
    },
    {
      id: "nl-edit-trend",
      label: "3 — Make this a trend",
      description: 'NL edit: "make this a line over the 13 weeks of Q4, only email and SMS".',
      userInput: "make this a line over the 13 weeks of Q4, only email and SMS",
      agentOpener: "Switching mark to line, filtering to email + SMS, weekly grain.",
      intent: "trend",
    },
    {
      id: "pin-and-share",
      label: "4 — Pin + share",
      description: "Pin the result of Scenario 3, open the share modal, see the Slack preview.",
      agentOpener: "Pinned. Share preview is ready below — Slack tab is selected.",
      intent: "trend",
      proactive: true,
    },
  ];

  /* The fixed eval summary the BTS panel reads. */
  const EVAL_SUMMARY = {
    runAt: "2026-05-07T20:06:00Z",
    mode: "fixtures",
    meanSpecSimilarity: 0.993,
    meanRecommenderScore: 0.99,
    cases: [
      { id: "01-compare-revenue-by-audience", score: 1.0, recommenderScore: 0.96, pass: true },
      { id: "02-compare-clicks-by-audience", score: 1.0, recommenderScore: 0.96, pass: true },
      { id: "03-trend-open-rate-over-time", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "04-trend-click-rate", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "05-decompose-q4-by-segment", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "06-proactive-channel-mix", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "07-rank-top-campaigns", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "08-rank-bottom-campaigns", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "09-distribute-revenue-mix", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "10-distribute-recipients", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "11-correlate-opens-vs-clicks", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "12-flag-low-open-rate", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "13-compare-conversions", score: 1.0, recommenderScore: 0.96, pass: true },
      { id: "14-trend-revenue-cumulative", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "15-decompose-revenue-by-month", score: 0.87, recommenderScore: 0.96, pass: true },
      { id: "16-rank-best-rpr", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "17-compare-vip-vs-others", score: 1.0, recommenderScore: 0.96, pass: true },
      { id: "18-trend-conversions", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "19-distribute-clicks", score: 1.0, recommenderScore: 1.0, pass: true },
      { id: "20-correlate-recipients-revenue", score: 1.0, recommenderScore: 1.0, pass: true },
    ],
  };

  window.DH_FIXTURES = {
    fixtureSpec,
    fixtureClarification,
    fixturePatch,
    applyPatch,
    SCENARIOS,
    scenarioById: Object.fromEntries(SCENARIOS.map((s) => [s.id, s])),
    EVAL_SUMMARY,
  };
})();
