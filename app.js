{
  const SYMBOLS = ["SOL/USDT", "BTC/USDT", "ETH/USDT"];
  const STATUS_VAR = { confirmed: "--st-confirmed", setup: "--st-setup", watch: "--st-watch", none: "--st-none", invalid: "--st-invalid" };
  const CYCLE_COLORS = ["#e63946", "#2a9d8f", "#e9a23b", "#6a4c93", "#3a86ff"];
  // Öffentlicher VAPID-Schlüssel für Web-Push (der private liegt nur als GitHub-Secret beim Versand-Job)
  const VAPID_PUBLIC_KEY = "BEw0ZOr7Em0NjdxiZuU3l7SV5qNAYG9Y26pTY2Oyo34CK3hIqRnlUaufF0rAzpWqL7pcTd1SMtZBCe2LdSkGw2s";
  const results = {};
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const sel = store.get("ew-cycle") || {}; // gewählter Zyklus pro Coin: Index oder "all"
  let current = SYMBOLS[0];
  let charts = [];
  let lastError = "";
  let resetView = null;

  const $ = (id) => document.getElementById(id);
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dec = (sym) => (sym.startsWith("BTC") ? 0 : 2);
  const money = (x, d = 2) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (x) => (x * 100).toFixed(1) + "%";
  const date = (ms) => new Date(ms).toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  const year = (ms) => new Date(ms).getUTCFullYear();
  const sec = (ms) => Math.floor(ms / 1000);

  // ── Laden ──
  async function loadAll() {
    $("refresh").disabled = true;
    $("stamp").textContent = "Lade Wochenkerzen von Binance …";
    const seen = store.get("ew-last-status") || {};
    const settled = await Promise.allSettled(SYMBOLS.map(async (sym) => {
      const df = await EW.loadWeekly(sym, 500);
      $("stamp").textContent = `${sym.split("/")[0]} geladen, rechne …`;
      await new Promise((ok) => setTimeout(ok, 0));
      const r = EW.analyze(sym, df);
      r.changed = seen[sym] !== undefined && seen[sym] !== r.signal.status;
      results[sym] = r;
    }));
    const failed = SYMBOLS.filter((_, i) => settled[i].status === "rejected");
    lastError = failed.length ? String(settled[SYMBOLS.indexOf(failed[0])].reason?.message || settled[SYMBOLS.indexOf(failed[0])].reason) : "";
    const now = new Date().toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    $("stamp").textContent = failed.length ? `Stand ${now} · Fehler bei ${failed.join(", ")}` : `Stand ${now} · Weekly · Binance`;
    const next = { ...seen };
    for (const s of SYMBOLS) if (results[s]) next[s] = results[s].signal.status;
    store.set("ew-last-status", next);
    $("refresh").disabled = false;
    renderCoins();
    renderDetail();
  }

  // ── Coin-Auswahl ──
  const shortStatus = (lvl) => ({ confirmed: "Bestätigt", setup: "Setup", watch: "Beobachten", none: "Kein Setup", invalid: "Ungültig" }[lvl]);
  function renderCoins() {
    $("coins").innerHTML = SYMBOLS.map((sym) => {
      const r = results[sym], name = sym.split("/")[0];
      const on = `aria-selected="${sym === current}"`;
      if (!r) return `<button class="coin" type="button" role="tab" data-sym="${sym}" ${on}><b>${name}</b><span class="px">nicht geladen</span></button>`;
      const px = r.df.c[r.df.c.length - 1];
      return `<button class="coin" type="button" role="tab" data-sym="${sym}" ${on}>
        <span class="head"><b>${name}</b>${r.changed ? `<span class="dotnew" title="Status neu"></span>` : ""}</span>
        <span class="px">${esc(money(px, dec(sym)))}</span>
        <span class="pill" style="color:${css(STATUS_VAR[r.signal.level])}">${esc(shortStatus(r.signal.level))}</span></button>`;
    }).join("");
  }
  $("coins").addEventListener("click", (e) => {
    const b = e.target.closest(".coin");
    if (!b) return;
    current = b.dataset.sym;
    try { history.replaceState(null, "", "#" + current.split("/")[0].toLowerCase()); } catch {}
    renderCoins();
    renderDetail();
  });

  // Gewählter Zyklus: gespeicherter Wert, sonst der neueste
  function selected(r) {
    const s = sel[r.symbol];
    if (s === "all") return "all";
    return Number.isInteger(s) && s < r.pairs.length ? s : r.pairs.length - 1;
  }
  const cycleLabel = (pr, k) => {
    const end = pr.abc && pr.abc.complete ? year(pr.abc.points[3].t) : "heute";
    return `Zyklus ${k + 1} · ${year(pr.imp.points[0].t)}–${end}`;
  };

  // ── Detailansicht ──
  function renderDetail() {
    charts.forEach((c) => c.remove());
    charts = [];
    resetView = null;
    const r = results[current];
    const el = $("detail");
    if (!r) {
      el.innerHTML = `<div class="error"><b>Keine Daten für ${esc(current)}.</b> Binance war nicht erreichbar – „Aktualisieren“ versuchen.
        ${lastError ? `<br>Fehler: <code>${esc(lastError)}</code>` : ""}
        <br>Mögliche Ursachen: keine Internetverbindung, ein Werbe-/Tracking-Blocker oder ein Netzwerk, das Binance-Adressen sperrt
        (data-api.binance.vision und api.binance.com).</div>`;
      return;
    }
    const sig = r.signal, d = dec(current);
    const col = css(STATUS_VAR[sig.level]);
    const last = r.df.c.length - 1;
    const open = sig.points ? r.pairs[sig.cycle] : r.pairs[r.pairs.length - 1];
    const fib = sig.points ? r.fibs[sig.cycle] : null;
    const imp = open && open.imp, c = sig.points && sig.points.C;
    const cRetr = imp && c ? (imp.points[5].p - c.p) / (imp.points[5].p - imp.points[0].p) : null;
    const z = fib && fib.zones[0];
    const s = selected(r);
    const rsiNow = sig.rsi[last];

    el.innerHTML = `
      <div class="status" style="--c:${col}">
        <p class="status-title">${esc(sig.status)}</p>
        <p>${esc(sig.summary)}</p>
        ${r.changed ? `<span class="new">Neu seit deinem letzten Besuch</span>` : ""}
      </div>
      <div class="figs">
        <div class="fig-n"><span>Preis</span><strong>${esc(money(r.df.c[last], d))}</strong><small>Woche ab ${esc(new Date(r.df.t[last]).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "UTC" }))}</small></div>
        <div class="fig-n"><span>C-Tief</span><strong>${c ? esc(money(c.p, d)) : "–"}</strong><small>${cRetr !== null ? esc(pct(cRetr)) + " Retracement" : "keine offene Korrektur"}</small></div>
        <div class="fig-n"><span>Zielzone</span><strong>${z ? esc(money(z.lo, 0) + "–" + money(z.hi, 0).slice(1)) : "–"}</strong><small>${z ? esc(z.why) : "keine Konfluenz"}</small></div>
        <div class="fig-n"><span>Bestätigung über</span><strong>${sig.trigger ? esc(money(sig.trigger.p, d)) : "–"}</strong><small>Wochenschluss</small></div>
      </div>
      <div class="grid">
        <div>
          <div class="chips" role="group" aria-label="Welcher Zyklus angezeigt wird">
            ${r.pairs.map((pr, k) => `<button class="chip" type="button" data-cy="${k}" aria-pressed="${s === k}"><i style="--k:${CYCLE_COLORS[k % CYCLE_COLORS.length]}"></i>${esc(cycleLabel(pr, k))}</button>`).join("")}
            <button class="chip" type="button" data-cy="all" aria-pressed="${s === "all"}">Alle</button>
          </div>
          ${cycleNote(r, s, d)}
          <div class="chart-wrap">
            <div class="chart" id="chart" role="img" aria-label="Wochenchart mit Wellenzählung und Fibonacci-Leveln"></div>
            <button class="reset" id="reset" type="button" title="Zoom und Ausschnitt zurücksetzen">
              <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
              Standardansicht</button>
          </div>
          <div class="legend">
            <span><i style="--k:${css("--fib")}"></i>Fib-Retracement</span>
            <span><i class="d" style="--k:${css("--proj")}"></i>C-Projektion</span>
            <span><i class="box" style="--k:${css("--zone")}"></i>Zielzone</span>
            <span><i class="d" style="--k:${css("--trig")}"></i>Bestätigung</span>
            <span><i style="--k:${css("--st-invalid")}"></i>Invalidierung (W0)</span>
          </div>
          <div class="rsi-head"><b>RSI · Kraft der letzten 14 Wochen</b><span>jetzt ${Number.isFinite(rsiNow) ? rsiNow.toFixed(0) : "–"}</span></div>
          <div class="rsi" id="rsi" role="img" aria-label="RSI 14 Weekly mit Divergenz-Linie von A nach C"></div>
          ${rsiExplain(sig)}
        </div>
        <div>
          <h2>Checkliste</h2>
          <ul class="rules">${sig.rules.map((x) => `
            <li><span class="mk ${x.ok ? "ok" : "no"}" aria-label="${x.ok ? "erfüllt" : "nicht erfüllt"}">${x.ok ? "✓" : "✗"}</span>
              <span><span class="nm">${esc(x.name)}</span><span class="dt">${esc(x.detail)}</span></span></li>`).join("")}
          </ul>
          ${sig.plans.length ? `<h2 style="margin-top:16px">Pläne</h2><div class="plans">${sig.plans.map((p) => planHtml(p, d)).join("")}</div>` : ""}
          ${countHtml(r, d)}
        </div>
      </div>`;
    drawCharts(r, s);
  }

  $("detail").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (chip) {
      const v = chip.dataset.cy === "all" ? "all" : Number(chip.dataset.cy);
      sel[current] = v;
      store.set("ew-cycle", sel);
      renderDetail();
      return;
    }
    if (e.target.closest("#reset") && resetView) resetView();
  });

  function cycleNote(r, s, d) {
    if (s === "all") return `<p class="note">Alle erkannten Zyklen. Fib-Level und Zielzonen gehören zur laufenden Korrektur.</p>`;
    const pr = r.pairs[s];
    if (!pr.abc || !pr.abc.complete) return "";
    const [w0, , , , , w5] = pr.imp.points, [, a, b, c] = pr.abc.points;
    const retr = (w5.p - c.p) / (w5.p - w0.p), cxa = (b.p - c.p) / (w5.p - a.p);
    return `<p class="note"><b>Abgeschlossen:</b> Impuls ${esc(money(w0.p, d))} → ${esc(money(w5.p, d))},
      Korrektur endete bei ${esc(money(c.p, d))} (${esc(date(c.t))}) = <b>${esc(pct(retr))}</b> Retracement, C-Welle = ${cxa.toFixed(2)}× A.</p>`;
  }

  function rsiExplain(sig) {
    const div = sig.points ? sig.rules[2].ok : null;
    return `<details class="explain"><summary>Was zeigt der RSI?</summary>
      <p>Der RSI (Relative-Stärke-Index) vergleicht die Aufwärts- mit den Abwärtsbewegungen der letzten 14 Wochen und ergibt einen Wert von 0 bis 100.
        <span class="k">Über 70</span> (rote Linie) ist der Coin stark gestiegen, <span class="k">unter 30</span> (grüne Linie) stark gefallen.</p>
      <p>Für die Checkliste zählt die <span class="k">Divergenz zwischen A und C</span>: Fällt der Preis bei C tiefer als bei A, der RSI aber
        <em>nicht</em> mehr so tief, lässt der Verkaufsdruck nach. Das ist eine bullische Divergenz und oft ein Zeichen, dass die Korrektur ausläuft.</p>
      ${div === null ? "" : div
        ? `<p class="ok-t">Jetzt: Linie A→C steigt – bullische Divergenz vorhanden.</p>`
        : `<p class="no-t">Jetzt: Linie A→C fällt – der RSI ist bei C tiefer als bei A, der Abverkauf hat noch volle Kraft.</p>`}
    </details>`;
  }

  function planHtml(p, d) {
    return `<div class="plan"><h3>${esc(p.name)}</h3><table>
      <tr><td>Einstieg</td><td>${esc(money(p.entry, d))}</td></tr>
      <tr><td>Stop</td><td>${esc(money(p.stop, d))} <span class="neg">(−${esc(pct(p.risk_pct))})</span></td></tr>
      ${p.targets.map((t) => `<tr><td>Ziel ${esc(t.label)}</td><td>${esc(money(t.price, d))} · CRV <span class="${t.crv < 1 ? "neg" : ""}">${Number.isFinite(t.crv) ? esc(t.crv.toFixed(1)) : "–"}</span></td></tr>`).join("")}
    </table></div>`;
  }

  function countHtml(r, d) {
    const rows = [];
    r.pairs.forEach((pr, k) => {
      pr.imp.points.forEach((p, j) => rows.push([`#${k + 1}`, `W${j}`, p]));
      if (pr.abc) pr.abc.points.slice(1).forEach((p, j) => rows.push([`#${k + 1}`, ["A", "B", pr.abc.complete ? "C" : "C (läuft)"][j], p]));
    });
    const fibRows = r.fibs.length ? r.fibs[r.fibs.length - 1] : null;
    return `<details><summary>Wellenzählung im Detail</summary>
      <table class="tbl"><thead><tr><th>Zyklus</th><th>Welle</th><th>Datum</th><th class="n">Preis</th></tr></thead><tbody>
      ${rows.map(([cy, w, p]) => `<tr><td>${cy}</td><td>${esc(w)}</td><td>${esc(date(p.t))}</td><td class="n">${esc(money(p.p, d))}</td></tr>`).join("")}
      </tbody></table>
      ${r.log.length ? `<p class="dt">${r.log.map(esc).join("<br>")}</p>` : ""}
    </details>
    ${fibRows ? `<details><summary>Fibonacci-Level (letzter Zyklus)</summary><table class="tbl"><tbody>
      ${fibRows.retracements.map((x) => `<tr><td>${esc(pct(x.r))} Retracement</td><td class="n">${esc(money(x.level, d))}</td></tr>`).join("")}
      ${fibRows.projections.map((x) => `<tr><td>C = ${esc(x.x)} × A</td><td class="n">${esc(money(x.level, d))}</td></tr>`).join("")}
    </tbody></table></details>` : ""}`;
  }

  // ── Zielzone: halbtransparente Fläche zwischen zwei Preisen (Series-Primitive) ──
  class ZoneBand {
    constructor(lo, hi, startTime, endTime, color, alpha, label) {
      Object.assign(this, { lo, hi, startTime, endTime, color, alpha, label });
      const band = this;
      this._view = {
        zOrder: () => "bottom",
        renderer: () => ({
          draw(target) {
            const s = band._series, ch = band._chart;
            if (!s || !ch) return;
            const y1 = s.priceToCoordinate(band.hi), y2 = s.priceToCoordinate(band.lo);
            if (y1 === null || y2 === null) return;
            const ts = ch.timeScale();
            let x0 = ts.timeToCoordinate(band.startTime);
            let x1 = band.endTime ? ts.timeToCoordinate(band.endTime) : null;
            target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
              if (x0 === null) x0 = 0;
              const xe = x1 === null ? bitmapSize.width : x1 * hr;
              const top = Math.min(y1, y2) * vr, h = Math.max(Math.abs(y2 - y1) * vr, 2 * vr), x = Math.max(0, x0) * hr;
              if (xe <= x) return;
              ctx.globalAlpha = band.alpha;
              ctx.fillStyle = band.color;
              ctx.fillRect(x, top, xe - x, h);
              ctx.globalAlpha = 1;
              ctx.font = `600 ${11 * vr}px Inter, sans-serif`;
              ctx.textBaseline = "top";
              ctx.fillText(band.label, x + 6 * hr, top + 3 * vr);
            });
          },
        }),
      };
    }
    attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; requestUpdate(); }
    detached() { this._chart = this._series = null; }
    updateAllViews() {}
    paneViews() { return [this._view]; }
  }

  // ── Charts ──
  function drawCharts(r, s) {
    const LW = window.LightweightCharts;
    if (!LW) { $("chart").textContent = "Chart-Bibliothek nicht geladen."; return; }
    const d = dec(r.symbol);
    const base = {
      autoSize: true,
      layout: { background: { type: "solid", color: "transparent" }, textColor: css("--mute"), fontFamily: "Inter, sans-serif", fontSize: 11 },
      grid: { vertLines: { color: css("--line") }, horzLines: { color: css("--line") } },
      timeScale: { borderColor: css("--line"), rightOffset: 4 },
      rightPriceScale: { borderColor: css("--line") },
      crosshair: { mode: LW.CrosshairMode.Normal },
      handleScale: { axisPressedMouseMove: { time: true, price: false } },
      // Seite muss am Handy über den Chart hinweg scrollbar bleiben
      handleScroll: { vertTouchDrag: false, mouseWheel: false },
    };
    const fmt = { type: "price", precision: d, minMove: d ? 0.01 : 1 };
    const n = r.df.t.length;
    const sig = r.signal;

    const chart = LW.createChart($("chart"), { ...base, rightPriceScale: { ...base.rightPriceScale, mode: LW.PriceScaleMode.Logarithmic } });
    charts.push(chart);
    const candles = chart.addCandlestickSeries({
      upColor: css("--up"), downColor: css("--down"), wickUpColor: css("--up"), wickDownColor: css("--down"),
      borderVisible: false, priceFormat: fmt,
    });
    candles.setData(r.df.t.map((t, i) => ({ time: sec(t), open: r.df.o[i], high: r.df.h[i], low: r.df.l[i], close: r.df.c[i] })));

    // Wellen: nur der gewählte Zyklus (oder alle)
    const shown = s === "all" ? r.pairs.map((_, k) => k) : [s];
    const markers = [];
    const waveLine = (pts, color, dashed) => {
      const ls = chart.addLineSeries({ color, lineWidth: 2, lineStyle: dashed ? LW.LineStyle.Dashed : LW.LineStyle.Solid,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: fmt });
      const data = [];
      for (const p of pts) if (!data.length || data[data.length - 1].time < sec(p.t)) data.push({ time: sec(p.t), value: p.p });
      ls.setData(data);
    };
    for (const k of shown) {
      const pr = r.pairs[k], color = CYCLE_COLORS[k % CYCLE_COLORS.length];
      waveLine(pr.imp.points, color, false);
      pr.imp.points.forEach((p, j) => markers.push({ time: sec(p.t), position: p.type === "H" ? "aboveBar" : "belowBar", color, shape: "circle", text: `W${j}`, size: 0.6 }));
      if (pr.abc) {
        waveLine(pr.abc.points, color, true);
        pr.abc.points.slice(1).forEach((p, j) => markers.push({ time: sec(p.t), position: p.type === "H" ? "aboveBar" : "belowBar", color, shape: "square", text: ["A", "B", pr.abc.complete ? "C" : "C?"][j], size: 0.6 }));
      }
    }
    markers.sort((a, b) => a.time - b.time);
    candles.setMarkers(markers);

    // Fib-Level: zum gewählten Zyklus, bei "Alle" zur laufenden Korrektur
    const fibIdx = s === "all" ? (sig.points ? sig.cycle : null) : s;
    if (fibIdx !== null && r.pairs[fibIdx].abc) {
      const pr = r.pairs[fibIdx], fib = r.fibs[fibIdx], isOpen = !pr.abc.complete;
      const line = (price, color, title, style = LW.LineStyle.Solid, width = 1) =>
        candles.createPriceLine({ price, color, lineWidth: width, lineStyle: style, axisLabelVisible: true, title });
      fib.retracements.forEach((x) => line(x.level, css("--fib"), `${(x.r * 100).toFixed(1)}%`));
      fib.projections.forEach((x) => line(x.level, css("--proj"), `C=${x.x}·A`, LW.LineStyle.Dashed));
      const startT = sec(pr.imp.points[5].t);
      const endT = isOpen ? null : sec(r.df.t[Math.min(n - 1, pr.abc.points[3].i + 6)]);
      fib.zones.forEach((zn, i) => candles.attachPrimitive(
        new ZoneBand(zn.lo, zn.hi, startT, endT, css("--zone"), i === 0 ? 0.22 : 0.12, `Zone ${i + 1}`)));
      if (isOpen && sig.points) {
        line(sig.trigger.p, css("--trig"), "Bestätigung", LW.LineStyle.LargeDashed, 2);
        line(pr.imp.points[0].p, css("--st-invalid"), "W0", LW.LineStyle.Solid, 2);
      }
    }

    // Standardausschnitt
    let from, to;
    if (s === "all") { from = Math.max(0, r.pairs[0].imp.points[0].i - 8); to = n + 4; }
    else {
      const pr = r.pairs[s];
      from = Math.max(0, pr.imp.points[0].i - 8);
      to = pr.abc && pr.abc.complete ? Math.min(n + 4, pr.abc.points[3].i + 16) : n + 4;
    }

    // RSI mit Divergenz-Linie A → C
    const rsiChart = LW.createChart($("rsi"), { ...base, timeScale: { ...base.timeScale, visible: false } });
    charts.push(rsiChart);
    const rsiS = rsiChart.addLineSeries({ color: css("--ink"), lineWidth: 1, priceLineVisible: false, lastValueVisible: true,
      priceFormat: { type: "price", precision: 0, minMove: 1 } });
    rsiS.setData(r.df.t.map((t, i) => (Number.isFinite(sig.rsi[i]) ? { time: sec(t), value: sig.rsi[i] } : { time: sec(t) })));
    rsiS.createPriceLine({ price: 70, color: css("--st-invalid"), lineWidth: 1, lineStyle: LW.LineStyle.Dotted, axisLabelVisible: true, title: "stark gestiegen" });
    rsiS.createPriceLine({ price: 30, color: css("--st-confirmed"), lineWidth: 1, lineStyle: LW.LineStyle.Dotted, axisLabelVisible: true, title: "stark gefallen" });
    if (sig.points && (s === "all" || s === sig.cycle)) {
      const div = sig.rules[2].ok, mc = css(div ? "--st-confirmed" : "--st-invalid");
      const [p1, p2] = [sig.points.A, sig.points.C].sort((a, b) => a.t - b.t);
      const dl = rsiChart.addLineSeries({ color: mc, lineWidth: 3, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      dl.setData([{ time: sec(p1.t), value: sig.rsi[p1.i] }, { time: sec(p2.t), value: sig.rsi[p2.i] }]);
      dl.setMarkers([p1, p2].map((p) => ({ time: sec(p.t), position: "inBar", color: mc, shape: "circle", size: 0.8,
        text: p === sig.points.A ? "A" : "C" })));
    }

    let syncing = false;
    const sync = (src, dst) => src.timeScale().subscribeVisibleLogicalRangeChange((rg) => {
      if (syncing || !rg) return;
      syncing = true; dst.timeScale().setVisibleLogicalRange(rg); syncing = false;
    });
    sync(chart, rsiChart); sync(rsiChart, chart);

    resetView = () => {
      chart.priceScale("right").applyOptions({ autoScale: true });
      rsiChart.priceScale("right").applyOptions({ autoScale: true });
      chart.timeScale().setVisibleLogicalRange({ from, to });
      rsiChart.timeScale().setVisibleLogicalRange({ from, to });
    };
    resetView();
  }

  // ── Web-Push ──
  const b64ToBytes = (b64) => {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
  };
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  function showCode(sub) {
    const code = $("push-code");
    code.value = JSON.stringify(sub);
    code.hidden = false;
    $("push-copy").hidden = false;
  }

  async function setupPush() {
    const text = $("push-text"), btn = $("push-btn");
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!supported) {
      text.textContent = isIOS && !standalone
        ? "Auf dem iPhone gehen Benachrichtigungen nur in der installierten App: in Safari Teilen → „Zum Home-Bildschirm“, dann die App vom Home-Bildschirm öffnen."
        : "Dieser Browser unterstützt keine Push-Benachrichtigungen.";
      return;
    }
    if (VAPID_PUBLIC_KEY.startsWith("__")) { text.textContent = "Push ist noch nicht eingerichtet."; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === "granted") {
      text.textContent = "Aktiv auf diesem Gerät. Du bekommst eine Nachricht, sobald sich bei SOL, BTC oder ETH der Status ändert (geprüft täglich und nach dem Wochenschluss). Der Code unten muss einmalig im Versand-Job hinterlegt sein.";
      showCode(sub);
      return;
    }
    if (Notification.permission === "denied") {
      text.textContent = "Benachrichtigungen sind für diese App blockiert. Erlaube sie in den Einstellungen (iPhone: Einstellungen → Mitteilungen → EW Monitor).";
      return;
    }
    text.textContent = "Lass dich benachrichtigen, wenn sich der Status eines Coins ändert, z.B. auf „LONG-SIGNAL BESTÄTIGT“ – auch wenn die App geschlossen ist.";
    btn.hidden = false;
  }

  $("push-btn").addEventListener("click", async () => {
    const text = $("push-text"), btn = $("push-btn");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { text.textContent = "Ohne Erlaubnis keine Benachrichtigungen."; return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
      btn.hidden = true;
      text.textContent = "Erlaubt. Kopiere jetzt den Code unten und hinterlege ihn einmalig im Versand-Job (GitHub-Secret PUSH_SUBSCRIPTIONS) – danach kommen die Nachrichten.";
      showCode(sub);
    } catch (e) {
      text.textContent = "Fehler beim Aktivieren: " + (e && e.message ? e.message : e);
    }
  });
  $("push-copy").addEventListener("click", async () => {
    const code = $("push-code");
    try { await navigator.clipboard.writeText(code.value); $("push-copy").textContent = "Kopiert ✓"; }
    catch { code.select(); $("push-copy").textContent = "Markiert – jetzt kopieren"; }
  });

  // ── Start ──
  $("refresh").addEventListener("click", loadAll);
  try {
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { renderCoins(); renderDetail(); });
  } catch {}
  window.addEventListener("unhandledrejection", (e) => {
    $("stamp").textContent = "Fehler: " + (e.reason && e.reason.message ? e.reason.message : e.reason);
  });
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").then(setupPush).catch((e) => { $("push-text").textContent = "Service Worker: " + e.message; });
  } else {
    $("push-text").textContent = location.protocol === "https:" ? "Dieser Browser unterstützt keine Push-Benachrichtigungen."
      : "Benachrichtigungen gibt es nur in der online installierten App.";
  }
  const fromHash = SYMBOLS.find((s) => "#" + s.split("/")[0].toLowerCase() === location.hash);
  if (fromHash) current = fromHash;
  renderCoins();
  loadAll();
}
