/* Elliott-Wave-Analyse im Browser – Port von waves.py + signals.py.
 * Muss dieselben Ergebnisse liefern wie die Python-Version
 * (Prüfung: node web/parity_test.js gegen tools/export_reference.py).
 * df = {t:[ms], o:[], h:[], l:[], c:[], v:[]}
 * Punkt = {t, p, i, type:"H"|"L"}
 */
(function (root) {
  "use strict";

  const CONFIG = {
    symbols: {
      "SOL/USDT": { cycle_drawdown: 0.70, lookback: 2, min_duration: 20 },
      "BTC/USDT": { cycle_drawdown: 0.60, lookback: 2, min_duration: 20 },
      "ETH/USDT": { cycle_drawdown: 0.70, lookback: 2, min_duration: 20 },
    },
    signal: {
      rsi_period: 14, rsi_div_min: 2.0, min_retracement: 0.786,
      zone_tolerance: 0.03, vol_window: 10, vol_ratio_max: 1.0,
      trigger_weeks: 4, stop_buffer: 0.03, target_retr: [0.618, 1.0],
    },
  };
  const RETRACEMENTS = [0.5, 0.618, 0.786, 0.886];
  const C_PROJECTIONS = [0.618, 1.0, 1.272, 1.618];

  const pt = (df, i, type) => ({ t: df.t[i], p: type === "H" ? df.h[i] : df.l[i], i, type });

  // ── Swings ──
  function findSwings(df, lookback = 2) {
    const n = df.t.length, highs = [], lows = [];
    for (let i = lookback; i < n - lookback; i++) {
      let mh = -Infinity, ml = Infinity;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (df.h[j] > mh) mh = df.h[j];
        if (df.l[j] < ml) ml = df.l[j];
      }
      if (df.h[i] === mh) highs.push(pt(df, i, "H"));
      if (df.l[i] === ml) lows.push(pt(df, i, "L"));
    }
    // stabil nach Index sortieren, H vor L bei gleichem Index (wie Python)
    const sw = highs.concat(lows).map((s, k) => [s, k]);
    sw.sort((a, b) => a[0].i - b[0].i || a[1] - b[1]);
    const out = [];
    for (const [s] of sw) {
      const last = out[out.length - 1];
      if (!last) out.push(s);
      else if (last.type === s.type) {
        if (s.type === "H" && s.p > last.p) out[out.length - 1] = s;
        else if (s.type === "L" && s.p < last.p) out[out.length - 1] = s;
      } else out.push(s);
    }
    return out;
  }

  // ── Regeln ──
  function validateImpulse(pts, vcfg = {}) {
    const [w0, w1, w2, w3, w4, w5] = pts.map((p) => p.p);
    const wave1 = w1 - w0, wave2 = w1 - w2, wave3 = w3 - w2, wave4 = w3 - w4, wave5 = w5 - w4;
    if (wave1 <= 0 || wave2 <= 0 || wave3 <= 0 || wave4 <= 0 || wave5 <= 0) return [false, null];
    if (w2 <= w0) return [false, null];
    if (w4 < w1 * (1 - (vcfg.w4_w1_tolerance || 0))) return [false, null];
    if (w3 <= w1) return [false, null];
    if (wave3 < wave1 && wave3 < wave5) return [false, null];
    if (w5 <= w3) return [false, null];
    return [true, { wave1, wave2_ret: wave2 / wave1, wave3, w3_extension: wave3 / wave1,
                    wave4_ret: wave4 / wave3, wave5, score: (w5 - w0) / w0 }];
  }

  function validateAbc(pts, vcfg = {}) {
    const [w0, wa, wb, wc] = pts.map((p) => p.p);
    const waveA = w0 - wa, waveB = wb - wa, waveC = wb - wc;
    if (waveA <= 0 || waveB <= 0 || waveC <= 0) return [false, null];
    const maxOver = vcfg.max_b_overshoot ?? 0.5;
    if (wb > w0 + waveA * maxOver) return [false, null];
    if (wc >= wa) return [false, null];
    const retB = waveB / waveA;
    if (retB < 0.3) return [false, null];
    return [true, { waveA, waveB_ret: retB, waveC, wc_vs_wa: waveC / waveA,
                    score: waveA / w0, expanded: wb > w0 }];
  }

  // ── Zyklus-Modus ──
  function extreme(df, a, b, type) {
    let best = a;
    for (let i = a; i <= b; i++) {
      if (type === "H" ? df.h[i] > df.h[best] : df.l[i] < df.l[best]) best = i;
    }
    return pt(df, best, type);
  }

  function findCycleTops(df, dd) {
    const tops = [];
    let ath = null;
    for (let i = 0; i < df.t.length; i++) {
      if (!ath || df.h[i] > ath.p) ath = pt(df, i, "H");
      if (df.l[i] <= ath.p * (1 - dd) && (!tops.length || tops[tops.length - 1].i !== ath.i)) tops.push(ath);
    }
    return tops;
  }

  function bestZigzag(df, swings, p0, pN, nInner, validate) {
    const other = { H: "L", L: "H" };
    const types = [];
    let t = other[p0.type];
    for (let k = 0; k < nInner; k++) { types.push(t); t = other[t]; }
    const pools = types.map((tt) => swings.filter((s) => s.type === tt && s.i >= p0.i && s.i <= pN.i));
    const isExt = (prev, mid, nxt) => extreme(df, prev.i, nxt.i, mid.type).p === mid.p;
    let best = null;

    function rec(k, chosen) {
      const prev = chosen[chosen.length - 1];
      if (k === nInner) {
        if (nInner && !isExt(chosen[chosen.length - 2], prev, pN)) return;
        const pts = chosen.concat([pN]);
        let info = null;
        if (validate) {
          const [ok, inf] = validate(pts);
          if (!ok) return;
          info = inf;
        }
        let score = 0;
        for (let j = 0; j < pts.length - 1; j++) score += Math.abs(Math.log(pts[j + 1].p / pts[j].p));
        if (!best || score > best.score) best = { score, pts, info };
        return;
      }
      for (const s of pools[k]) {
        if (s.i < prev.i || (s.i === prev.i && !(prev.type === "H" && chosen.length > 1))) continue;
        if (s.i >= pN.i) break;
        if (chosen.length > 1 && !isExt(chosen[chosen.length - 2], prev, s)) continue;
        rec(k + 1, chosen.concat([s]));
      }
    }
    rec(0, [p0]);
    return best;
  }

  function analyzeCycles(df, cfg, vcfg = {}) {
    const swings = findSwings(df, cfg.lookback ?? 2);
    const tops = findCycleTops(df, cfg.cycle_drawdown);
    const minBars = cfg.min_duration ?? 20;
    const pairs = [];
    const log = [];
    let prevTopBar = 0;
    const vImp = (p) => validateImpulse(p, vcfg);
    const vAbc = (p) => validateAbc(p, vcfg);

    tops.forEach((top, k) => {
      const w0 = extreme(df, prevTopBar, top.i, "L");
      prevTopBar = top.i;
      if (top.i - w0.i < minBars) return;
      let res = bestZigzag(df, swings, w0, top, 4, vImp);
      if (!res && pairs.length) {
        const bigW0 = pairs[pairs.length - 1].imp.points[0];
        const coarse = findSwings(df, cfg.merge_lookback ?? 4);
        res = bestZigzag(df, coarse, bigW0, top, 4, vImp);
        if (res) {
          log.push(`Top ${top.p.toFixed(0)}: kein Impuls im Zyklus → größerer Grad ab W0 ${bigW0.p.toFixed(0)}`);
          pairs.pop();
        }
      }
      if (!res) { log.push(`Top ${top.p.toFixed(0)}: keine gültige Zählung`); return; }
      const imp = { points: res.pts, info: res.info };

      const last = df.t.length - 1;
      const isLast = k + 1 >= tops.length;
      const end = isLast ? last : tops[k + 1].i;
      const cPt = extreme(df, top.i, end, "L");
      const abcRes = bestZigzag(df, swings, top, cPt, 2, vAbc);
      let abc = null;
      if (abcRes) {
        abc = { points: abcRes.pts, info: abcRes.info, complete: !isLast };
        if (isLast) {
          abc.info.c_status = df.c[last] > abcRes.pts[2].p ? "C evtl. fertig (Preis über B)" : "C läuft";
        }
      }
      pairs.push({ imp, abc });
    });
    return { pairs, log };
  }

  // ── Fibonacci ──
  function fibTargets(imp, abc, maxRatio = 1.4) {
    const w0 = imp.points[0].p, w5 = imp.points[5].p, move = w5 - w0;
    const retracements = RETRACEMENTS.map((r) => ({ r, level: w5 - move * r }));
    let projections = [], zones = [];
    if (abc) {
      const a = abc.points[1].p, b = abc.points[2].p, waveA = w5 - a;
      projections = C_PROJECTIONS.map((x) => ({ x, level: b - waveA * x })).filter((p) => p.level > w0);
      const cands = [];
      for (const { r, level: rp } of retracements) {
        for (const { x, level: pp } of projections) {
          if (Math.max(rp, pp) < a * 0.98) {
            const ratio = Math.max(rp, pp) / Math.min(rp, pp);
            if (ratio <= maxRatio) {
              cands.push({ ratio, lo: Math.min(rp, pp), hi: Math.max(rp, pp),
                           why: `${(r * 100).toFixed(1)}% + C=${fmtX(x)}·A` });
            }
          }
        }
      }
      cands.sort((p, q) => p.ratio - q.ratio || p.lo - q.lo || p.hi - q.hi);
      zones = cands.slice(0, 2);
    }
    return { retracements, projections, zones };
  }
  const fmtX = (x) => String(+x.toFixed(3)); // wie Pythons {x:g}

  // ── Signale ──
  function rsi(close, period = 14) {
    const n = close.length, out = new Array(n).fill(NaN);
    const a = 1 / period;
    let up = NaN, dn = NaN;
    for (let i = 1; i < n; i++) {
      const d = close[i] - close[i - 1];
      const u = Math.max(d, 0), w = Math.max(-d, 0);
      if (Number.isNaN(up)) { up = u; dn = w; } else { up = (1 - a) * up + a * u; dn = (1 - a) * dn + a * w; }
      out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    }
    return out;
  }

  const mean = (arr) => arr.reduce((s, x) => s + x, 0) / arr.length;
  const $ = (x, d = 2) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);

  function evaluate(df, pairs, cfgIn = {}) {
    const cfg = { ...CONFIG.signal, ...cfgIn };
    const r = rsi(df.c, cfg.rsi_period);
    const open = pairs.map((pr, i) => ({ ...pr, idx: i }))
      .filter((pr) => pr.abc && !pr.abc.complete && pr.abc.points.length > 3);
    if (!open.length) {
      return { status: "KEIN SETUP", level: "none", rsi: r, rules: [], plans: [],
               summary: "Keine offene ABC-Korrektur – neuer Zyklus läuft oder Zählung unklar." };
    }
    const { imp, abc, idx } = open[open.length - 1];
    const last = df.t.length - 1;
    const qvol = df.v.map((v, i) => v * df.c[i]);
    const close = df.c[last];
    const w0 = imp.points[0], w5 = imp.points[5];
    const [, a, b, c] = abc.points;
    const fib = fibTargets(imp, abc);
    const swings = findSwings(df, 2);
    const rules = [];
    const rule = (name, ok, detail) => rules.push({ name, ok: !!ok, detail });

    const valid = close > w0.p;
    rule("Zählung gültig (über W0)", valid, `Preis ${$(close)} vs. W0 ${$(w0.p)}`);

    const tol = cfg.zone_tolerance, zones = fib.zones;
    const cRetr = (w5.p - c.p) / (w5.p - w0.p);
    const inZone = zones.some((z) => z.lo * (1 - tol) <= c.p && c.p <= z.hi * (1 + tol));
    const deep = cRetr >= cfg.min_retracement;
    const zoneTxt = zones.length ? zones.map((z) => `${$(z.lo, 0)}–${$(z.hi, 0).slice(1)}`).join(" / ") : "keine";
    rule(`C im Fib-Kaufbereich (≥${(cfg.min_retracement * 100).toFixed(1)}% oder Zone)`, deep || inZone,
         `Tief ${$(c.p)} = ${(cRetr * 100).toFixed(1)}% Retr., ${inZone ? "in" : "nicht in"} Zielzone (${zoneTxt})`);

    const rsiC = r[c.i];
    const cands = [{ n: "A", i: a.i, p: a.p }].concat(
      swings.filter((s) => s.type === "L" && s.i > b.i && s.i < c.i && s.p > c.p).map((s) => ({ n: "Zwischentief", i: s.i, p: s.p })));
    const div = cands.filter((x) => r[x.i] < rsiC - cfg.rsi_div_min);
    let divTxt;
    if (div.length) {
      const m = div.reduce((p, q) => (r[q.i] < r[p.i] ? q : p));
      divTxt = `RSI ${rsiC.toFixed(0)} am C-Tief > ${r[m.i].toFixed(0)} am ${m.n} (${$(m.p)}, ${day(df.t[m.i])})`;
    } else divTxt = `RSI ${rsiC.toFixed(0)} am C-Tief ist das tiefste seit B`;
    rule("Bullische RSI-Divergenz", div.length > 0, divTxt);

    const n = cfg.vol_window;
    const volC = mean(qvol.slice(Math.max(c.i - n + 1, 0), c.i + 1));
    const volA = mean(qvol.slice(Math.max(a.i - n + 1, 0), a.i + 1));
    const ratio = volC / volA;
    rule("Volumen sinkt (Erschöpfung)", ratio < cfg.vol_ratio_max, `Ø ${n}W vor C-Tief = ${ratio.toFixed(2)}× Ø vor A`);

    const tw = cfg.trigger_weeks;
    let s0 = Math.max(b.i + 1, c.i - tw), s1 = c.i;
    if (s1 <= s0) { s0 = c.i; s1 = c.i + 1; }
    let ti = s0;
    for (let i = s0; i < s1; i++) if (df.h[i] > df.h[ti]) ti = i;
    const trigger = pt(df, ti, "H");
    let firstAbove = -1, maxAfter = -Infinity;
    for (let i = c.i + 1; i <= last; i++) {
      if (firstAbove < 0 && df.c[i] > trigger.p) firstAbove = i;
      maxAfter = Math.max(maxAfter, df.c[i]);
    }
    const broke = firstAbove >= 0;
    const tTxt = broke ? ` ✓ seit ${day(df.t[firstAbove])}`
      : c.i === last ? " – C-Tief ist die aktuelle Woche" : ` – höchster Schluss seitdem ${$(maxAfter)}`;
    rule(`Wochenschluss über ${tw}W-Hoch vor C-Tief`, broke, `Trigger ${$(trigger.p)}` + tTxt);

    const exhaust = rules[2].ok || rules[3].ok;
    let status, level, summary;
    if (!valid) { status = "UNGÜLTIG – KEIN LONG"; level = "invalid"; summary = "Preis unter W0: Die Impulszählung ist falsch."; }
    else if (!rules[1].ok) { status = "KEIN SETUP"; level = "none"; summary = "C hat den Fib-Kaufbereich noch nicht erreicht."; }
    else if (exhaust && broke) { status = "LONG-SIGNAL BESTÄTIGT"; level = "confirmed"; summary = "Kaufbereich, Erschöpfung und Strukturbruch erfüllt."; }
    else if (exhaust) { status = "SETUP – BESTÄTIGUNG ABWARTEN"; level = "setup"; summary = `Bestätigung bei Wochenschluss über ${$(trigger.p)}.`; }
    else { status = "BEOBACHTEN"; level = "watch"; summary = "Im Kaufbereich, aber noch keine Erschöpfungssignale."; }

    const buf = cfg.stop_buffer, leg = b.p - c.p;
    const tgts = cfg.target_retr.map((x) => ({ label: x < 1 ? `${(x * 100).toFixed(1)}% von B→C` : "B", price: c.p + leg * x }));
    const plan = (name, entry, stop) => {
      const risk = entry - stop;
      return { name, entry, stop, risk_pct: risk / entry,
               targets: tgts.map((t) => ({ ...t, crv: risk > 0 ? (t.price - entry) / risk : NaN })) };
    };
    const plans = [];
    if (valid && rules[1].ok && !broke) {
      const floor = Math.min(c.p, ...zones.map((z) => z.lo));
      plans.push(plan("Aggressiv (jetzt, ohne Bestätigung)", close, floor * (1 - buf)));
    }
    if (valid) plans.push(plan("Konservativ (bei Bestätigung)", broke ? df.c[firstAbove] : trigger.p, c.p * (1 - buf)));

    return { status, level, summary, rules, plans, trigger, cycle: idx, rsi: r, points: { A: a, C: c } };
  }

  // ── Daten ──
  async function loadWeekly(symbol, limit = 500) {
    const s = symbol.replace("/", "");
    const hosts = ["https://data-api.binance.vision", "https://api.binance.com"];
    let lastErr;
    for (const h of hosts) {
      try {
        // Timeout, damit ein gesperrter/hängender Host nicht ewig blockiert
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 12000);
        let res;
        try {
          res = await fetch(`${h}/api/v3/klines?symbol=${s}&interval=1w&limit=${limit}`, { signal: ctrl.signal });
        } catch (e) {
          throw new Error(`${new URL(h).host}: ${e.name === "AbortError" ? "keine Antwort nach 12 s" : e.message}`);
        } finally { clearTimeout(timer); }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = await res.json();
        const df = { t: [], o: [], h: [], l: [], c: [], v: [] };
        for (const k of rows) {
          df.t.push(k[0]); df.o.push(+k[1]); df.h.push(+k[2]); df.l.push(+k[3]); df.c.push(+k[4]); df.v.push(+k[5]);
        }
        return df;
      } catch (e) { lastErr = lastErr ? new Error(`${lastErr.message} · ${e.message}`) : e; }
    }
    throw lastErr;
  }

  function analyze(symbol, df) {
    const cfg = CONFIG.symbols[symbol];
    const { pairs, log } = analyzeCycles(df, cfg, cfg.validation || {});
    const signal = evaluate(df, pairs);
    const fibs = pairs.map((p) => fibTargets(p.imp, p.abc));
    return { symbol, df, pairs, fibs, signal, log };
  }

  root.EW = { CONFIG, findSwings, findCycleTops, analyzeCycles, fibTargets, evaluate, rsi, loadWeekly, analyze };
})(typeof window !== "undefined" ? window : globalThis);
