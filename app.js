/* Drawing Hands — browser-only orchestrator + UI for the static prototype.
 *
 * No backend, no fetch, no SSE. Everything runs in the browser:
 *  - Profiler reads window.DH_SAMPLE_DATA
 *  - Designer / Clarifier / Editor / Annotator are deterministic fixtures
 *    (window.DH_FIXTURES)
 *  - Recommender runs the same ~30 rules as the TS implementation
 *  - Persistence is localStorage (charts + dashboard)
 *  - Vega-Lite renders directly via the global vegaEmbed
 */
(function () {
  "use strict";

  /* ------------------ tiny DOM helpers ------------------ */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  function el(tag, attrs, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) e.setAttribute(k, "");
      else if (v === false || v == null) {/* skip */}
      else e.setAttribute(k, String(v));
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return e;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ------------------ state ------------------ */
  const state = {
    demoMode: true,
    currentCard: null,
    pendingClarification: null,
    lastTrace: null,
    pinboard: [],
  };

  /* ------------------ Profiler (no LLM) ------------------ */
  function profile() {
    const rows = window.DH_SAMPLE_DATA;
    const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
    const fields = headers.map((name) => {
      const values = rows.map((r) => r[name]);
      const distinct = new Set(values.filter((v) => v != null).map(String)).size;
      const allNumbers = values.every((v) => v == null || typeof v === "number");
      const allDates = values.every((v) => v == null || /^\d{4}-\d{2}-\d{2}/.test(String(v)));
      let type = "nominal";
      if (allDates) type = "temporal";
      else if (allNumbers) type = "quantitative";
      const summary = { name, type, cardinality: distinct, missingCount: 0 };
      if (type === "quantitative") {
        const nums = values.filter((v) => typeof v === "number");
        summary.range = {
          min: Math.min.apply(null, nums),
          max: Math.max.apply(null, nums),
          mean: nums.reduce((a, b) => a + b, 0) / nums.length,
        };
      } else if (type === "nominal") {
        const counts = new Map();
        for (const v of values) {
          if (v == null) continue;
          counts.set(String(v), (counts.get(String(v)) || 0) + 1);
        }
        summary.topValues = Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([value, count]) => ({ value, count }));
      }
      return summary;
    });
    return { ref: "csv://sample-mailchimp-campaigns", rowCount: rows.length, fields, sample: rows.slice(0, 5) };
  }

  /* ------------------ orchestrator (state machine) ------------------ */
  const TRACE = []; // mutable during a run, snapshot to state.lastTrace

  function emitTrace(ev) {
    TRACE.push({ ...ev, t: Date.now() - TRACE._start });
  }

  async function runChatTurn(input, onEvent) {
    TRACE.length = 0;
    TRACE._start = Date.now();
    emitTrace({ kind: "state", state: "started" });
    const scenario = input.scenarioId ? window.DH_FIXTURES.scenarioById[input.scenarioId] : null;

    if (scenario) {
      onEvent({ kind: "scenario", scenario });
      onEvent({ kind: "agent-message", role: "agent", text: scenario.agentOpener });
      await sleep(300); // visible "thinking"
    }

    /* Edit branch */
    if (input.editOf) {
      emitTrace({ kind: "state", state: "editing" });
      onEvent({ kind: "state", state: "editing" });
      const parent = loadCard(input.editOf.cardId);
      if (!parent) {
        onEvent({ kind: "error", message: `Unknown chart id ${input.editOf.cardId}` });
        return;
      }
      emitTrace({ kind: "tool_call", tool: "profile_data", args: {} });
      const data = profile();
      emitTrace({ kind: "tool_result", tool: "profile_data", durationMs: 1, ok: true });
      emitTrace({ kind: "agent_call", agent: "editor", model: "claude-3-5-haiku-latest" });
      const patch = window.DH_FIXTURES.fixturePatch(input.scenarioId, input.message);
      const next = window.DH_FIXTURES.applyPatch(parent.spec, patch);
      next.version = (parent.spec.version || 1) + 1;
      next.parentSpecId = parent.id;
      const recResult = window.DH_RECOMMENDER.evaluateSpec(next, data);
      next.provenance = {
        tools: ["profile_data", "edit_chart"],
        recommenderScore: recResult.score,
        defects: recResult.defects.map((d) => d.reason),
        createdAt: new Date().toISOString(),
      };
      onEvent({ kind: "spec", spec: next, recommenderScore: recResult.score, defects: recResult.defects.map((d) => `${d.ruleId}: ${d.reason}`) });
      const card = commitChart(next, parent.id);
      emitTrace({ kind: "tool_call", tool: "commit_chart", args: { intent: next.intent } });
      emitTrace({ kind: "tool_result", tool: "commit_chart", durationMs: 1, ok: true });
      emitTrace({ kind: "final", vizCardId: card.id, recommenderScore: recResult.score });
      onEvent({ kind: "card", card });
      state.lastTrace = TRACE.slice();
      return;
    }

    /* Profile */
    emitTrace({ kind: "tool_call", tool: "profile_data", args: { ref: "csv://sample-mailchimp-campaigns" } });
    onEvent({ kind: "state", state: "profiling" });
    const data = profile();
    emitTrace({ kind: "tool_result", tool: "profile_data", durationMs: 2, ok: true, result: { rowCount: data.rowCount } });

    /* Clarify */
    if (!input.confirmed && !(scenario && scenario.proactive)) {
      emitTrace({ kind: "agent_call", agent: "clarifier", model: "claude-3-5-haiku-latest" });
      onEvent({ kind: "state", state: "clarifying" });
      const result = window.DH_FIXTURES.fixtureClarification(input.scenarioId);
      if (!result.clarified && result.questions.length > 0 && !input.clarificationAnswers) {
        onEvent({ kind: "clarification", result });
        state.lastTrace = TRACE.slice();
        return; // wait for answer
      }
      if (input.clarificationAnswers) {
        onEvent({ kind: "intent-confirmed", intent: scenario ? scenario.intent : "compare", preferences: input.clarificationAnswers });
      }
    }

    const intent = scenario ? scenario.intent : inferIntent(input.message);

    /* Design */
    emitTrace({ kind: "agent_call", agent: "designer", model: "claude-3-5-sonnet-latest" });
    onEvent({ kind: "state", state: "designing" });
    await sleep(400);
    const spec = window.DH_FIXTURES.fixtureSpec(input.scenarioId || "fallback", intent);

    /* Annotate (fixtures already include headlines) */
    emitTrace({ kind: "agent_call", agent: "annotator", model: "claude-3-5-haiku-latest" });
    onEvent({ kind: "state", state: "annotating" });
    await sleep(150);

    /* Recommend (rules engine, no LLM) */
    onEvent({ kind: "state", state: "recommending" });
    const recResult = window.DH_RECOMMENDER.evaluateSpec(spec, data);
    spec.provenance = {
      tools: ["profile_data", "design_spec", "annotate_chart", "recommend_specs"],
      recommenderScore: recResult.score,
      defects: recResult.defects.map((d) => d.reason),
      createdAt: new Date().toISOString(),
    };
    onEvent({
      kind: "spec",
      spec,
      recommenderScore: recResult.score,
      defects: recResult.defects.map((d) => `${d.ruleId}: ${d.reason}`),
    });

    /* Commit */
    onEvent({ kind: "state", state: "committing" });
    const card = commitChart(spec);
    emitTrace({ kind: "final", vizCardId: card.id, recommenderScore: recResult.score });
    onEvent({ kind: "card", card });
    state.lastTrace = TRACE.slice();
  }

  function inferIntent(message) {
    const m = (message || "").toLowerCase();
    if (m.includes("trend") || m.includes("over time") || m.includes("change")) return "trend";
    if (m.includes("rank") || m.includes("top ")) return "rank";
    if (m.includes("split") || m.includes("by ") || m.includes("decompose")) return "decompose";
    if (m.includes("distribut") || m.includes("share") || m.includes("mix")) return "distribute";
    if (m.includes("anomaly") || m.includes("flag") || m.includes("weird")) return "flag";
    return "compare";
  }

  /* ------------------ Persistence (localStorage) ------------------ */
  const LS_CARDS = "dh.charts";
  const LS_DASH = "dh.dashboard";

  function loadAll() {
    try { return JSON.parse(localStorage.getItem(LS_CARDS) || "{}"); } catch { return {}; }
  }
  function saveAll(o) { localStorage.setItem(LS_CARDS, JSON.stringify(o)); }
  function loadCard(id) { return loadAll()[id] || null; }
  function commitChart(spec, parentId) {
    const all = loadAll();
    const id = "card_" + Math.random().toString(36).slice(2, 10);
    const now = new Date().toISOString();
    const parent = parentId ? all[parentId] : null;
    const card = {
      id, spec,
      createdAt: now, updatedAt: now,
      history: parent ? [...(parent.history || []), parent.id] : [],
    };
    all[id] = card;
    saveAll(all);
    return card;
  }

  function loadDashboard() {
    try { return JSON.parse(localStorage.getItem(LS_DASH) || '{"entries":[]}'); } catch { return { entries: [] }; }
  }
  function saveDashboard(d) { localStorage.setItem(LS_DASH, JSON.stringify(d)); }
  function pinToDashboard(cardId) {
    const d = loadDashboard();
    if (d.entries.find((e) => e.cardId === cardId)) return d;
    d.entries.push({ cardId, position: d.entries.length, pinnedAt: new Date().toISOString() });
    saveDashboard(d);
    return d;
  }
  function unpinFromDashboard(cardId) {
    const d = loadDashboard();
    d.entries = d.entries.filter((e) => e.cardId !== cardId).map((e, i) => ({ ...e, position: i }));
    saveDashboard(d);
    return d;
  }
  function resetAll() {
    localStorage.removeItem(LS_CARDS);
    localStorage.removeItem(LS_DASH);
  }

  /* ------------------ chart rendering ------------------ */
  function inlineSpec(spec) {
    const out = JSON.parse(JSON.stringify(spec));
    for (const k of ["intent","headline","annotations","highlights","narrative","provenance","permissions","refresh","version","parentSpecId"]) delete out[k];
    if (out.data && out.data.ref === "csv://sample-mailchimp-campaigns") {
      out.data = { values: window.DH_SAMPLE_DATA };
    }
    out.$schema = "https://vega.github.io/schema/vega-lite/v5.json";
    return out;
  }

  async function mountVegaDark(host, spec) {
    const inline = inlineSpec(spec);
    inline.background = "transparent";
    inline.config = Object.assign({}, inline.config || {}, {
      background: "transparent",
      view: { stroke: "transparent" },
      axis: {
        labelColor: "#241c15",
        titleColor: "#241c15",
        gridColor: "rgba(36,28,21,0.06)",
        domainColor: "rgba(36,28,21,0.2)",
        tickColor: "rgba(36,28,21,0.2)",
        labelFont: "Helvetica Neue, Helvetica, Arial, sans-serif",
        titleFont: "Helvetica Neue, Helvetica, Arial, sans-serif",
      },
      legend: { labelColor: "#241c15", titleColor: "#241c15", labelFont: "Helvetica Neue, Helvetica, Arial, sans-serif" },
      title: { color: "#241c15" },
    });
    inline.width = "container";
    try {
      await vegaEmbed(host, inline, { actions: false, renderer: "svg" });
    } catch (err) {
      host.innerHTML = `<div class="dh-render-fail">Render failed: ${err.message}</div>`;
    }
  }

  /* ------------------ chat surface ------------------ */
  function appendBubble(role, body) {
    const messages = $("#chatMessages");
    if (!messages) return null;
    const wrap = el("div", { class: `dh-bubble dh-bubble-${role}` });
    if (role === "agent") {
      wrap.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
    }
    if (typeof body === "string") {
      wrap.appendChild(el("span", { html: body }));
    } else {
      wrap.appendChild(body);
    }
    messages.appendChild(wrap);
    messages.scrollTop = messages.scrollHeight;
    return wrap;
  }

  /* ------------------ chart card chrome ------------------ */
  function clearCanvas() {
    const c = $("#chartCanvas");
    if (c) c.innerHTML = "";
  }

  function renderChartCard(card) {
    state.currentCard = card;
    clearCanvas();
    const canvas = $("#chartCanvas");
    if (!canvas) return;

    const versionLabel = card.history && card.history.length > 0
      ? `v${card.spec.version || 1} of ${card.history.length + 1}`
      : `v${card.spec.version || 1}`;

    const headline = el("p", { class: "dh-card-headline", contenteditable: true, spellcheck: false }, card.spec.headline || "Untitled chart");
    const meta = el("p", { class: "dh-card-meta" },
      `${card.spec.intent} · ${versionLabel}${card.spec.provenance && card.spec.provenance.recommenderScore != null ? ` · recommender ${(card.spec.provenance.recommenderScore).toFixed(2)}` : ""}`,
    );

    const vegaHost = el("div", { class: "dh-vega-host" });

    const toolbar = el(
      "div", { class: "dh-card-toolbar" },
      el("button", { class: "dh-btn dh-btn-primary", onClick: () => onPin(card.id) }, "Pin"),
      el("button", { class: "dh-btn", onClick: () => onShareOpen(card.id) }, "Share"),
      el("button", { class: "dh-btn", onClick: () => onAnnotate(card.id) }, "Annotate"),
      card.history && card.history.length > 0
        ? el("button", { class: "dh-btn dh-btn-version", onClick: () => onRestoreParent(card) }, `${versionLabel} · restore v1`)
        : null,
    );

    const editInput = el("input", { class: "dh-edit-input", type: "text", placeholder: "Describe a change… (e.g. 'make this a line chart')" });
    editInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && editInput.value.trim()) {
        const text = editInput.value.trim();
        editInput.value = "";
        onEdit(card.id, text);
      }
    });
    const editRow = el("div", { class: "dh-edit-row" }, editInput, el("span", { class: "dh-hint" }, "↵ to apply"));

    const cardEl = el("div", { class: "dh-card" }, headline, meta, toolbar, vegaHost, editRow);
    canvas.appendChild(cardEl);
    refreshBts();
    mountVegaDark(vegaHost, card.spec);
  }

  /* ------------------ Pinboard ------------------ */
  function refreshPinboard() {
    const dash = loadDashboard();
    const all = loadAll();
    state.pinboard = dash.entries.map((e) => all[e.cardId]).filter(Boolean);
    renderPinboard();
  }

  function renderPinboard() {
    const root = $("#pinboardGrid");
    const counter = $("#dhPinboardCount");
    if (!root) return;
    root.innerHTML = "";
    if (counter) counter.textContent = `${state.pinboard.length} pinned`;
    if (state.pinboard.length === 0) {
      root.appendChild(el("div", { class: "dh-pinboard-empty" }, "Pin a chart from the panel above to start your dashboard."));
      return;
    }
    for (const card of state.pinboard) {
      const vega = el("div", { class: "dh-pin-vega" });
      const tile = el("div", { class: "dh-pin" },
        el("button", { class: "dh-pin-unpin", onClick: () => { unpinFromDashboard(card.id); refreshPinboard(); } }, "Unpin"),
        el("p", { class: "dh-pin-headline" }, card.spec.headline || "Untitled"),
        el("p", { class: "dh-pin-meta" }, `${card.spec.intent} · v${card.spec.version || 1} · ${new Date(card.updatedAt).toLocaleDateString()}`),
        vega,
      );
      root.appendChild(tile);
      mountVegaDark(vega, card.spec);
    }
  }

  /* ------------------ Behind-the-Scenes ------------------ */
  function refreshBts() {
    const traceTab = $("#dhBtsTrace");
    const specTab = $("#dhBtsSpec");
    if (specTab) {
      specTab.innerHTML = "";
      const pre = el("pre", { class: "dh-pre" }, JSON.stringify(state.currentCard ? state.currentCard.spec : "(no chart yet)", null, 2));
      specTab.appendChild(pre);
    }
    if (traceTab) {
      traceTab.innerHTML = "";
      const events = state.lastTrace || [];
      if (events.length === 0) {
        traceTab.appendChild(el("p", { class: "dh-bts-empty" }, "Run a scenario to see the trace."));
      } else {
        for (const ev of events) {
          let cls = "";
          if (ev.kind === "tool_call" || ev.kind === "tool_result") cls = "dh-tool";
          else if (ev.kind === "agent_call") cls = "dh-agent";
          else if (ev.kind === "error") cls = "dh-error";
          traceTab.appendChild(el("div", { class: `dh-bts-trace-event ${cls}` },
            `${String(ev.t).padStart(5, " ")}ms · ${ev.kind}${ev.tool ? " · " + ev.tool : ""}${ev.agent ? " · " + ev.agent : ""}${ev.model ? " · " + ev.model : ""}${ev.durationMs ? ` (${ev.durationMs}ms)` : ""}${ev.message ? " · " + ev.message : ""}`,
          ));
        }
      }
    }
  }

  function refreshEvalTab() {
    const root = $("#dhBtsEval");
    if (!root) return;
    const data = window.DH_FIXTURES.EVAL_SUMMARY;
    root.innerHTML = "";
    const meta = el("div", { class: "dh-bts-eval-meta" },
      el("div", { class: "dh-bts-eval-stat" },
        el("p", { class: "dh-bts-eval-stat-value" }, data.meanSpecSimilarity.toFixed(3)),
        el("p", { class: "dh-bts-eval-stat-label" }, "Spec similarity"),
      ),
      el("div", { class: "dh-bts-eval-stat" },
        el("p", { class: "dh-bts-eval-stat-value" }, data.meanRecommenderScore.toFixed(3)),
        el("p", { class: "dh-bts-eval-stat-label" }, "Recommender score"),
      ),
      el("div", { class: "dh-bts-eval-stat" },
        el("p", { class: "dh-bts-eval-stat-value" }, `${data.cases.filter((c) => c.pass).length}/${data.cases.length}`),
        el("p", { class: "dh-bts-eval-stat-label" }, "Passing"),
      ),
    );
    root.appendChild(meta);
    const list = el("div", { class: "dh-bts-eval-list" });
    for (const c of data.cases) {
      list.appendChild(el("div", { class: "dh-bts-trace-event" },
        `${c.pass ? "✓" : "✗"} ${c.id.padEnd(34, " ")} ${c.score.toFixed(2)}  ${c.recommenderScore.toFixed(2)}`,
      ));
    }
    root.appendChild(list);
    root.appendChild(el("p", { class: "dh-hint", style: "margin-top:12px" },
      `Run from ${new Date(data.runAt).toLocaleString()} · mode: ${data.mode}. In production, every PR runs the full set in CI.`,
    ));
  }

  function refreshRulesTab() {
    const root = $("#dhBtsRules");
    if (!root) return;
    const rules = window.DH_RECOMMENDER.rules;
    root.innerHTML = "";
    const byCategory = new Map();
    for (const r of rules) {
      if (!byCategory.has(r.category)) byCategory.set(r.category, []);
      byCategory.get(r.category).push(r);
    }
    root.appendChild(el("p", { class: "dh-hint" },
      `${rules.length} rules across ${byCategory.size} categories. Each candidate VizSpec runs through every rule; hard fails reject, soft fails subtract from a 0..1 confidence score.`,
    ));
    for (const [cat, list] of byCategory.entries()) {
      root.appendChild(el("h4", { class: "dh-bts-rules-cat" }, cat));
      const ul = el("ul", { class: "dh-bts-rules-list" });
      for (const r of list) ul.appendChild(el("li", {}, r.id));
      root.appendChild(ul);
    }
  }

  function refreshSkillsTab() {
    const root = $("#dhBtsSkills");
    if (!root) return;
    root.innerHTML = "";
    const skills = [
      { name: "chart-selection", desc: "Map intent + data shape to mark + encoding. The 7 hard rules (zero-baselined bars, no >5-category pies, time on x for trends, etc.). Loaded on every Designer turn." },
      { name: "perceptual-rules", desc: "Cleveland & McGill / Mackinlay encoding-effectiveness ranking. Position > length > angle > area > color value > color hue. Color rules, axis rules, when to break the rules." },
      { name: "mailchimp-metrics", desc: "Domain glossary for the campaign performance dataset. Open Rate vs CTR, RPR, audience semantics, common pitfalls (e.g. percentage strings, AMPP)." },
    ];
    for (const s of skills) {
      root.appendChild(el("div", { class: "dh-bts-skill" },
        el("h4", {}, s.name + ".md"),
        el("p", {}, s.desc),
      ));
    }
    root.appendChild(el("p", { class: "dh-hint", style: "margin-top:12px" },
      "In the production system these are markdown files under src/skills/ that the Designer loads into its system prompt on demand. Tune behavior in production by editing files, not retraining.",
    ));
  }

  function switchBtsTab(tab) {
    for (const t of ["trace", "spec", "eval", "rules", "skills"]) {
      const btn = $$('button[data-bts="' + t + '"]')[0];
      const body = $("#dhBts" + t.charAt(0).toUpperCase() + t.slice(1));
      const active = t === tab;
      if (btn) btn.classList.toggle("dh-active", active);
      if (body) body.hidden = !active;
    }
    if (tab === "eval") refreshEvalTab();
    if (tab === "rules") refreshRulesTab();
    if (tab === "skills") refreshSkillsTab();
  }

  /* ------------------ Share modal ------------------ */
  function buildSharePreview(card, channel) {
    const headline = card.spec.headline || "Untitled chart";
    const annotations = card.spec.annotations || [];
    if (channel === "slack") {
      return {
        blocks: [
          { type: "header", text: { type: "plain_text", text: "Drawing Hands · " + headline } },
          { type: "section", text: { type: "mrkdwn", text: `*${headline}*\n_${card.spec.intent} chart · v${card.spec.version || 1}_` } },
          { type: "image", image_url: "https://placeholder/chart.png", alt_text: headline },
          ...(annotations.length ? [{ type: "context", elements: annotations.map((a) => ({ type: "mrkdwn", text: ":pushpin: " + a.text })) }] : []),
          { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open in Mailchimp" }, url: "#" }] },
        ],
      };
    }
    if (channel === "email") {
      return {
        subject: headline,
        html: `<!doctype html><html><body style="font-family:Helvetica,Arial,sans-serif;color:#241c15;background:#FAFAF7;padding:24px">
          <h2 style="color:#007C89;margin:0 0 8px">${headline}</h2>
          <p style="color:#5C4F45;margin:0 0 16px">Generated by Drawing Hands · v${card.spec.version || 1}</p>
          <div style="background:#fff;border:1px solid #EBE9E1;border-radius:8px;padding:16px;text-align:center">[chart image embeds here]</div>
          ${annotations.length ? `<ul>${annotations.map((a) => `<li>${a.text}</li>`).join("")}</ul>` : ""}
          <p style="color:#8B7E72;font-size:12px;margin-top:24px">This is a Drawing Hands demo preview — no message will actually be sent.</p>
          </body></html>`,
      };
    }
    return { text: `${headline}${annotations[0] ? " — " + annotations[0].text : ""}`.slice(0, 280) };
  }

  function onShareOpen(cardId) {
    const card = loadCard(cardId);
    if (!card) return;
    const root = $("#modalRoot");
    if (!root) return;
    root.innerHTML = "";

    const close = () => { root.innerHTML = ""; };

    const body = el("div", { class: "dh-modal-body", id: "dhShareBody" });

    function renderTab(tab) {
      const preview = buildSharePreview(card, tab);
      body.innerHTML = "";
      if (tab === "slack") {
        const wrap = el("div", { class: "dh-preview-block dh-preview-slack" });
        for (const b of preview.blocks) {
          if (b.type === "header") wrap.appendChild(el("div", { class: "dh-preview-slack-header" }, b.text.text));
          else if (b.type === "section") wrap.appendChild(el("div", { html: (b.text.text || "").replace(/\*([^*]+)\*/g, "<strong>$1</strong>").replace(/_([^_]+)_/g, "<em>$1</em>") }));
          else if (b.type === "image") wrap.appendChild(el("div", { class: "dh-preview-slack-img" }, "📊 [chart preview embeds here on send]"));
          else if (b.type === "context") {
            const ctx = el("div", { class: "dh-preview-context" });
            for (const e of b.elements) ctx.appendChild(el("div", { html: e.text.replace(/:pushpin:/g, "📌 ") }));
            wrap.appendChild(ctx);
          } else if (b.type === "actions") {
            const row = el("div", { class: "dh-preview-actions" });
            for (const a of b.elements) row.appendChild(el("button", { class: "dh-btn dh-btn-primary" }, a.text.text));
            wrap.appendChild(row);
          }
        }
        body.appendChild(wrap);
      } else if (tab === "email") {
        const wrap = el("div", { class: "dh-preview-block dh-preview-email" },
          el("p", { class: "dh-hint" }, `Subject: ${preview.subject}`),
          (() => { const ifr = el("iframe", { srcdoc: preview.html, sandbox: "" }); return ifr; })(),
        );
        body.appendChild(wrap);
      } else {
        body.appendChild(el("div", { class: "dh-preview-block dh-preview-sms" }, preview.text));
      }
    }

    const setTab = (tab) => {
      for (const t of ["slack", "email", "sms"]) {
        const b = $$('[data-share-tab="' + t + '"]', root)[0];
        if (b) b.classList.toggle("dh-active", t === tab);
      }
      renderTab(tab);
    };

    const modal = el(
      "div", { class: "dh-modal-backdrop", onClick: (e) => { if (e.target.classList.contains("dh-modal-backdrop")) close(); } },
      el("div", { class: "dh-modal" },
        el("div", { class: "dh-modal-head" },
          el("h3", {}, "Share preview"),
          el("button", { class: "dh-modal-close", onClick: close }, "×"),
        ),
        el("div", { class: "dh-modal-tabs" },
          el("button", { class: "dh-modal-tab dh-active", "data-share-tab": "slack", onClick: () => setTab("slack") }, "Slack"),
          el("button", { class: "dh-modal-tab", "data-share-tab": "email", onClick: () => setTab("email") }, "Email"),
          el("button", { class: "dh-modal-tab", "data-share-tab": "sms", onClick: () => setTab("sms") }, "SMS"),
        ),
        body,
        el("div", { class: "dh-modal-foot" },
          el("label", {}, el("input", { type: "checkbox" }), " I confirm what's being shared"),
          el("div", { class: "dh-modal-foot-actions" },
            el("button", { class: "dh-btn", onClick: close }, "Close"),
            el("button", { class: "dh-btn dh-btn-primary dh-btn-disabled", disabled: true, title: "Demo mode — no messages will be sent" }, "Send"),
          ),
        ),
      ),
    );
    root.appendChild(modal);
    renderTab("slack");
  }

  /* ------------------ actions ------------------ */
  function onPin(cardId) {
    pinToDashboard(cardId);
    refreshPinboard();
    appendBubble("agent", "<em>Pinned to your dashboard.</em>");
    document.querySelector("#dhPinboard")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function onAnnotate() {
    appendBubble("agent", "<em>Click the headline above the chart to edit it. Annotations are anchored to data and update on refresh.</em>");
  }
  function onRestoreParent(card) {
    const parentId = card.history[card.history.length - 1];
    const parent = loadCard(parentId);
    if (parent) {
      renderChartCard(parent);
      appendBubble("agent", "<em>Restored to v1.</em>");
    }
  }
  async function onEdit(cardId, message) {
    appendBubble("user", message);
    const bubble = appendBubble("agent", "");
    bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
    bubble.appendChild(el("em", {}, " editing…"));
    await runChatTurn({ message, editOf: { cardId }, scenarioId: state.demoMode ? "nl-edit-trend" : undefined, confirmed: true }, (event) => {
      if (event.kind === "card") {
        bubble.innerHTML = "";
        bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
        bubble.appendChild(el("span", { html: ` Done — switched to <strong>${event.card.spec.intent}</strong>. Earlier versions are one click away in the toolbar.` }));
        renderChartCard(event.card);
      }
      if (event.kind === "error") {
        bubble.innerHTML = "";
        bubble.appendChild(el("em", {}, "Edit failed: " + event.message));
      }
    });
  }

  async function onSend(text, scenarioId) {
    if (!scenarioId && !text) return;
    if (!scenarioId) appendBubble("user", text);

    const bubble = appendBubble("agent", "");
    bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
    bubble.appendChild(el("em", {}, " thinking…"));

    await runChatTurn({ message: text, scenarioId }, (event) => {
      if (event.kind === "scenario") {
        bubble.innerHTML = "";
        bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
        bubble.appendChild(el("span", {}, " " + event.scenario.agentOpener));
      } else if (event.kind === "agent-message" && event.role === "agent") {
        bubble.innerHTML = "";
        bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
        bubble.appendChild(el("span", {}, " " + event.text));
      } else if (event.kind === "clarification") {
        const q = event.result.questions[0];
        const wrap = el("div", { class: "dh-clarify" },
          el("p", { class: "dh-clarify-q" }, q.question),
          el("p", { class: "dh-clarify-why" }, q.whyAsking || ""),
          el("div", { class: "dh-clarify-options" },
            ...q.options.map((opt) =>
              el("button", { class: "dh-clarify-opt", onClick: () => onClarifyAnswer(text, scenarioId, q.axis, opt.id, opt.label) }, opt.label),
            ),
          ),
        );
        bubble.innerHTML = "";
        bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
        bubble.appendChild(wrap);
      } else if (event.kind === "intent-confirmed") {
        appendBubble("agent", "Got it. Building a <strong>" + event.intent + "</strong> chart with your preferences.");
      } else if (event.kind === "card") {
        renderChartCard(event.card);
        // Also: scenario 4 auto-pins + opens share preview
        if (scenarioId === "pin-and-share") {
          pinToDashboard(event.card.id);
          refreshPinboard();
          setTimeout(() => onShareOpen(event.card.id), 300);
        }
      } else if (event.kind === "error") {
        bubble.innerHTML = "";
        bubble.appendChild(el("em", {}, event.message));
      }
    });
  }

  async function onClarifyAnswer(originalText, scenarioId, axis, answerId, answerLabel) {
    appendBubble("user", "<em>" + answerLabel + "</em>");
    const bubble = appendBubble("agent", "");
    bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
    bubble.appendChild(el("em", {}, " building…"));
    await runChatTurn({
      message: originalText,
      scenarioId: scenarioId || "clarify-q4",
      clarificationAnswers: { [axis]: answerId },
      confirmed: true,
    }, (event) => {
      if (event.kind === "intent-confirmed") {
        bubble.innerHTML = "";
        bubble.appendChild(el("span", { class: "dh-chat-avatar" }, "DH"));
        bubble.appendChild(el("span", {}, " Building net Q4 revenue by segment, split by channel."));
      } else if (event.kind === "card") {
        renderChartCard(event.card);
      }
    });
  }

  /* ------------------ scenario chips + demo controls ------------------ */
  function renderScenarioChips() {
    const root = $("#scenarioChips");
    if (!root) return;
    root.innerHTML = "";
    if (!state.demoMode) return;
    for (const s of window.DH_FIXTURES.SCENARIOS) {
      root.appendChild(
        el("button", { class: "dh-scenario-chip", onClick: () => onSend(s.userInput || "", s.id) }, s.label),
      );
    }
  }

  function setDemoMode(on) {
    state.demoMode = on;
    const toggle = $("#dhDemoToggle");
    if (toggle) {
      toggle.classList.toggle("dh-on", on);
      toggle.textContent = on ? "Demo mode · ON" : "Demo mode · OFF";
    }
    renderScenarioChips();
  }

  /* ------------------ init ------------------ */
  function init() {
    /* Demo controls */
    $("#dhDemoToggle")?.addEventListener("click", () => setDemoMode(!state.demoMode));
    $("#dhResetBtn")?.addEventListener("click", () => {
      resetAll();
      state.currentCard = null;
      state.lastTrace = null;
      $("#chatMessages").innerHTML = "";
      const canvas = $("#chartCanvas");
      if (canvas) canvas.innerHTML = '<div class="dh-empty-state"><p class="dh-eyebrow-small">Live visualization</p><h3>Pick a scenario to start</h3><p>Drawing Hands will render a real Vega-Lite chart here — with a generated headline, anchored annotations, and a save / pin / edit / share toolbar.</p></div>';
      refreshPinboard();
      refreshBts();
      welcome();
    });

    /* Tabs (visual only — Drawing Hands tab is the active one) */
    $$('.mc-tab').forEach((tab) => {
      tab.addEventListener("click", (e) => {
        e.preventDefault();
        if (tab.dataset.tab !== "dh") {
          // Soft hint: tabs other than DH are static in this prototype
          appendBubble("agent", "<em>The other Reports tabs are static in this prototype — Drawing Hands is the live experience.</em>");
        }
      });
    });

    /* Send button + Enter */
    const input = $("#userInput");
    const send = $("#sendBtn");
    function dispatch() {
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      onSend(text);
    }
    send?.addEventListener("click", dispatch);
    input?.addEventListener("keydown", (e) => { if (e.key === "Enter") dispatch(); });

    /* BTS tabs */
    $$('button[data-bts]').forEach((b) => {
      b.addEventListener("click", () => switchBtsTab(b.dataset.bts));
    });

    setDemoMode(true);
    refreshPinboard();
    refreshBts();
    refreshEvalTab();
    welcome();
  }

  function welcome() {
    appendBubble("agent",
      "<strong>Drawing Hands</strong> is online inside Mailchimp Reports. Pick a scenario above, type a question, or open Behind the scenes to see the trace, raw spec, eval scores, recommender rules, and skills.",
    );
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
