/* Drawing Hands — recommender rules engine, ported to vanilla JS for the
 * browser-only prototype. Mirrors the TypeScript implementation under
 * src/recommender/ in the main repo (~30 rules across 6 categories).
 *
 * Each rule.evaluate(spec, data) returns one of:
 *   { ok: true }
 *   { softFail: true, weight, reason }
 *   { hardFail: true, reason }
 */
(function () {
  function markType(spec) {
    if (typeof spec.mark === "string") return spec.mark;
    if (spec.mark && typeof spec.mark === "object") return spec.mark.type || "unknown";
    return "unknown";
  }

  function knownFieldNames(spec, data) {
    const names = new Set((data && data.fields ? data.fields : []).map((f) => f.name));
    for (const step of spec.transform || []) {
      if (Array.isArray(step.aggregate)) {
        for (const a of step.aggregate) if (a.as) names.add(a.as);
      }
      if (typeof step.as === "string") names.add(step.as);
      if (Array.isArray(step.window)) {
        for (const w of step.window) if (w.as) names.add(w.as);
      }
    }
    return names;
  }

  function fieldByName(data, name) {
    if (!name || !data || !data.fields) return undefined;
    return data.fields.find((f) => f.name === name);
  }

  /* The rule registry — keep names + categories aligned with the TS source. */
  const rules = [
    {
      id: "mark.trend-uses-line-or-area",
      category: "mark-by-data-type",
      evaluate(spec) {
        if (spec.intent !== "trend") return { ok: true };
        const m = markType(spec);
        if (m === "line" || m === "area") return { ok: true };
        return { softFail: true, weight: 20, reason: `intent="trend" but mark=${m}; prefer line or area` };
      },
    },
    {
      id: "mark.compare-prefers-bar",
      category: "mark-by-data-type",
      evaluate(spec) {
        if (spec.intent !== "compare") return { ok: true };
        const m = markType(spec);
        if (m === "bar" || m === "rect") return { ok: true };
        if (m === "arc") return { hardFail: true, reason: 'intent="compare" must not use a pie; use bar (length is more accurate than angle)' };
        return { softFail: true, weight: 15, reason: `intent="compare" usually wants a bar; got ${m}` };
      },
    },
    {
      id: "mark.distribute-pie-bounded",
      category: "mark-by-data-type",
      evaluate(spec, data) {
        if (markType(spec) !== "arc") return { ok: true };
        const colorField = fieldByName(data, spec.encoding && spec.encoding.color && spec.encoding.color.field);
        const card = (colorField && colorField.cardinality) || 0;
        if (spec.intent !== "distribute") return { hardFail: true, reason: 'arc/pie is only allowed when intent="distribute"' };
        if (card > 5) return { hardFail: true, reason: `pie chart with ${card} categories is unreadable; use a bar` };
        return { ok: true };
      },
    },
    {
      id: "mark.rank-prefers-bar",
      category: "mark-by-data-type",
      evaluate(spec) {
        if (spec.intent !== "rank") return { ok: true };
        const m = markType(spec);
        if (m === "bar") return { ok: true };
        return { softFail: true, weight: 10, reason: `intent="rank" should be a bar (sorted); got ${m}` };
      },
    },
    {
      id: "encoding.quantitative-on-position",
      category: "encoding-effectiveness",
      evaluate(spec) {
        const m = markType(spec);
        if (m === "arc") return { ok: true };
        const xType = spec.encoding && spec.encoding.x && spec.encoding.x.type;
        const yType = spec.encoding && spec.encoding.y && spec.encoding.y.type;
        if (xType === "quantitative" || yType === "quantitative") return { ok: true };
        return { softFail: true, weight: 15, reason: "no quantitative field on a position channel" };
      },
    },
    {
      id: "encoding.time-on-x-for-trend",
      category: "encoding-effectiveness",
      evaluate(spec) {
        if (spec.intent !== "trend") return { ok: true };
        const xType = spec.encoding && spec.encoding.x && spec.encoding.x.type;
        if (xType === "temporal") return { ok: true };
        return { softFail: true, weight: 25, reason: "trend charts must put time on x" };
      },
    },
    {
      id: "encoding.color-not-quantitative-only",
      category: "encoding-effectiveness",
      evaluate(spec) {
        const colorType = spec.encoding && spec.encoding.color && spec.encoding.color.type;
        const xField = spec.encoding && spec.encoding.x && spec.encoding.x.field;
        const yField = spec.encoding && spec.encoding.y && spec.encoding.y.field;
        if (colorType === "quantitative" && !xField && !yField) {
          return { hardFail: true, reason: "color cannot be the only encoding of a quantitative magnitude" };
        }
        return { ok: true };
      },
    },
    {
      id: "encoding.x-field-exists",
      category: "encoding-effectiveness",
      evaluate(spec, data) {
        const x = spec.encoding && spec.encoding.x && spec.encoding.x.field;
        if (!x) return { ok: true };
        if (knownFieldNames(spec, data).has(x)) return { ok: true };
        return { hardFail: true, reason: `x.field "${x}" is not in the data summary or any transform output` };
      },
    },
    {
      id: "encoding.y-field-exists",
      category: "encoding-effectiveness",
      evaluate(spec, data) {
        const y = spec.encoding && spec.encoding.y && spec.encoding.y.field;
        if (!y) return { ok: true };
        if (knownFieldNames(spec, data).has(y)) return { ok: true };
        return { hardFail: true, reason: `y.field "${y}" is not in the data summary or any transform output` };
      },
    },
    {
      id: "axis.bar-y-zero-baseline",
      category: "legend-and-axes",
      evaluate(spec) {
        const m = markType(spec);
        if (m !== "bar" && m !== "rect") return { ok: true };
        const yScale = spec.encoding && spec.encoding.y && spec.encoding.y.scale;
        if (yScale && yScale.zero === false) return { hardFail: true, reason: "bar chart y-axis must include zero" };
        return { ok: true };
      },
    },
    {
      id: "axis.bar-sort-order",
      category: "legend-and-axes",
      evaluate(spec) {
        if (spec.intent !== "compare" && spec.intent !== "rank") return { ok: true };
        const m = markType(spec);
        if (m !== "bar") return { ok: true };
        const sort = (spec.encoding && spec.encoding.x && spec.encoding.x.sort) ||
                     (spec.encoding && spec.encoding.y && spec.encoding.y.sort);
        if (sort) return { ok: true };
        return { softFail: true, weight: 8, reason: "compare/rank bars should be sorted (use sort: '-y')" };
      },
    },
    {
      id: "axis.label-rotation-modest",
      category: "legend-and-axes",
      evaluate(spec) {
        const angle = spec.encoding && spec.encoding.x && spec.encoding.x.axis && spec.encoding.x.axis.labelAngle;
        if (typeof angle !== "number") return { ok: true };
        if (angle <= -45 || angle >= 45) return { softFail: true, weight: 4, reason: `x labelAngle of ${angle}° is hard to read` };
        return { ok: true };
      },
    },
    {
      id: "color.cardinality-bound",
      category: "color-and-tone",
      evaluate(spec, data) {
        const field = fieldByName(data, spec.encoding && spec.encoding.color && spec.encoding.color.field);
        if (!field) return { ok: true };
        if (field.cardinality > 7 && field.type !== "quantitative") {
          return { softFail: true, weight: 8, reason: `${field.name} has ${field.cardinality} distinct values; >7 hues is hard to map` };
        }
        return { ok: true };
      },
    },
    {
      id: "a11y.headline-non-empty",
      category: "accessibility",
      evaluate(spec) {
        if (spec.headline && String(spec.headline).trim().length > 0) return { ok: true };
        return { softFail: true, weight: 6, reason: "headline is empty; screen readers and exports rely on it" };
      },
    },
    {
      id: "a11y.tooltip-present",
      category: "accessibility",
      evaluate(spec) {
        const m = markType(spec);
        if (m === "text" || m === "rule") return { ok: true };
        const t = spec.encoding && spec.encoding.tooltip;
        if (t) return { ok: true };
        return { softFail: true, weight: 3, reason: "no tooltip channel; hover-to-see-values is a free trust-builder" };
      },
    },
    {
      id: "a11y.too-many-annotations",
      category: "accessibility",
      evaluate(spec) {
        if ((spec.annotations || []).length > 3) {
          return { softFail: true, weight: 5, reason: `${spec.annotations.length} annotations dilutes the message; ≤2 is best` };
        }
        return { ok: true };
      },
    },
    {
      id: "grammar.encoding-or-layer-present",
      category: "vega-lite-grammar",
      evaluate(spec) {
        if (spec.encoding && Object.keys(spec.encoding).length > 0) return { ok: true };
        if (spec.layer && spec.layer.length > 0) return { ok: true };
        return { hardFail: true, reason: "spec has no encoding and no layer — nothing will render" };
      },
    },
    {
      id: "grammar.intent-supported",
      category: "vega-lite-grammar",
      evaluate(spec) {
        const known = ["compare", "trend", "decompose", "rank", "distribute", "correlate", "flag"];
        if (known.includes(spec.intent)) return { ok: true };
        return { hardFail: true, reason: `unknown intent "${spec.intent}"` };
      },
    },
    {
      id: "grammar.data-source-resolvable",
      category: "vega-lite-grammar",
      evaluate(spec) {
        const data = spec.data;
        if (!data) return { hardFail: true, reason: "spec.data missing" };
        if ("ref" in data || "url" in data || "values" in data || "name" in data) return { ok: true };
        return { hardFail: true, reason: "data has none of {ref, url, values, name}" };
      },
    },
  ];

  const MAX_SOFT_WEIGHT = 100;

  function evaluateSpec(spec, data) {
    const defects = [];
    let totalSoft = 0;
    let hardRejected = false;
    for (const rule of rules) {
      let v;
      try {
        v = rule.evaluate(spec, data);
      } catch (e) {
        defects.push({ ruleId: rule.id, category: rule.category, severity: "soft", reason: `rule errored: ${e.message}` });
        continue;
      }
      if (v.ok) continue;
      if (v.hardFail) {
        defects.push({ ruleId: rule.id, category: rule.category, severity: "hard", reason: v.reason });
        hardRejected = true;
      } else if (v.softFail) {
        defects.push({ ruleId: rule.id, category: rule.category, severity: "soft", reason: v.reason });
        totalSoft += v.weight;
      }
    }
    const score = Math.max(0, 1 - totalSoft / MAX_SOFT_WEIGHT);
    return { score: hardRejected ? 0 : score, defects, hardRejected };
  }

  window.DH_RECOMMENDER = { rules, evaluateSpec };
})();
