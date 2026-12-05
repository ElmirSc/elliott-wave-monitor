{
  const SYMBOLS = ["SOL/USDT", "BTC/USDT", "ETH/USDT"];
  const STATUS_VAR = { confirmed: "--st-confirmed", setup: "--st-setup", watch: "--st-watch", none: "--st-none", invalid: "--st-invalid" };
  const CYCLE_COLORS = ["#e63946", "#2a9d8f", "#e9a23b", "#6a4c93", "#3a86ff"];
  const results = {};
  let current = SYMBOLS[0];
  let charts = [];
  let lastError = "";

  const $ = (id) => document.getElementById(id);
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dec = (sym) => (sym.startsWith("BTC") ? 0 : 2);
  const money = (x, d = 2) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (x) => (x * 100).toFixed(1) + "%";
  const date = (ms) => new Date(ms).toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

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
    const now = new Date().toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
    $("stamp").textContent = failed.length
      ? `Stand ${now} · Fehler bei ${failed.join(", ")}`
      : `Stand ${now} · Weekly · Binance`;
    const next = { ...seen };
    for (const s of SYMBOLS) if (results[s]) next[s] = results[s].signal.status;
    store.set("ew-last-status", next);
    $("refresh").disabled = false;
    renderCoins();
    renderDetail();
  }

  // ── Coin-Auswahl ──
  function renderCoins() {
    $("coins").innerHTML = SYMBOLS.map((sym) => {
      const r = results[sym];
      const name = sym.split("/")[0];
      if (!r) return `<button class="coin" type="button" role="tab" data-sym="${sym}" aria-selected="${sym === current}"><b>${name}</b><span class="px">nicht geladen</span></button>`;
      const px = r.df.c[r.df.c.length - 1];
      const col = css(STATUS_VAR[r.signal.level]);
      return `<button class="coin" type="button" role="tab" data-sym="${sym}" aria-selected="${sym === current}">
        <b>${name}${r.changed ? " •" : ""}</b><span class="px">${esc(money(px, dec(sym)))}</span>
        <span class="pill" style="color:${col}">${esc(shortStatus(r.signal.level))}</span></button>`;
    }).join("");
  }
  const shortStatus = (lvl) => ({ confirmed: "Bestätigt", setup: "Setup", watch: "Beobachten", none: "Kein Setup", invalid: "Ungültig" }[lvl]);

  $("coins").addEventListener("click", (e) => {
    const b = e.target.closest(".coin");
    if (!b) return;
    current = b.dataset.sym;
    try { history.replaceState(null, "", "#" + current.split("/")[0].toLowerCase()); } catch {}
    renderCoins();
    renderDetail();
  });

  // ── Detailansicht ──
  function renderDetail() {
    charts.forEach((c) => c.remove());
    charts = [];
    const r = results[current];
    const el = $("detail");
    if (!r) {
      el.innerHTML = `<div class="error"><b>Keine Daten für ${esc(current)}.</b> Binance war nicht erreichbar – „Aktualisieren“ versuchen.
        ${lastError ? `<br>Fehler: <code>${esc(lastError)}</code>` : ""}
        <br>Mögliche Ursachen: keine Internetverbindung, ein Werbe-/Tracking-Blocker oder ein Netzwerk, das Binance-Adressen sperrt
        (data-api.binance.vision und api.binance.com). Die Vorschau im Claude-Fenster hat grundsätzlich kein Internet.</div>`;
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
          <div class="chart" id="chart" role="img" aria-label="Wochenchart mit Wellenzählung und Fibonacci-Leveln"></div>
          <div class="rsi" id="rsi" role="img" aria-label="RSI 14 Weekly"></div>
          <div class="legend">
            <span><i style="--k:${css("--fib")}"></i>Fib-Retracement</span>
            <span><i class="d" style="--k:${css("--proj")}"></i>C-Projektion</span>
            <span><i class="box" style="--k:${css("--zone")}"></i>Zielzone</span>
            <span><i class="d" style="--k:${css("--trig")}"></i>Bestätigung</span>
            <span><i style="--k:${css("--st-invalid")}"></i>Invalidierung (W0)</span>
          </div>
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
    drawCharts(r);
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
    constructor(lo, hi, startTime, color, alpha, label) {
      Object.assign(this, { lo, hi, startTime, color, alpha, label });
      const band = this;
      this._view = {
        zOrder: () => "bottom",
        renderer: () => ({
          draw(target) {
            const s = band._series, ch = band._chart;
            if (!s || !ch) return;
            const y1 = s.priceToCoordinate(band.hi), y2 = s.priceToCoordinate(band.lo);
            if (y1 === null || y2 === null) return;
            let x0 = ch.timeScale().timeToCoordinate(band.startTime);
            if (x0 === null) x0 = 0;
            target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
              const top = Math.min(y1, y2) * vr, h = Math.max(Math.abs(y2 - y1) * vr, 2 * vr), x = Math.max(0, x0) * hr;
              ctx.globalAlpha = band.alpha;
              ctx.fillStyle = band.color;
              ctx.fillRect(x, top, bitmapSize.width - x, h);
              ctx.globalAlpha = 1;
              ctx.font = `${600} ${11 * vr}px Inter, sans-serif`;
              ctx.fillStyle = band.color;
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
  function drawCharts(r) {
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
    const sec = (ms) => Math.floor(ms / 1000);
    const fmt = { type: "price", precision: d, minMove: d ? 0.01 : 1 };

    const chart = LW.createChart($("chart"), { ...base, rightPriceScale: { ...base.rightPriceScale, mode: LW.PriceScaleMode.Logarithmic } });
    charts.push(chart);
    const candles = chart.addCandlestickSeries({
      upColor: css("--up"), downColor: css("--down"), wickUpColor: css("--up"), wickDownColor: css("--down"),
      borderVisible: false, priceFormat: fmt,
    });
    candles.setData(r.df.t.map((t, i) => ({ time: sec(t), open: r.df.o[i], high: r.df.h[i], low: r.df.l[i], close: r.df.c[i] })));

    const markers = [];
    const waveLine = (pts, color, dashed) => {
      const s = chart.addLineSeries({ color, lineWidth: 2, lineStyle: dashed ? LW.LineStyle.Dashed : LW.LineStyle.Solid,
        priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: fmt });
      const data = [];
      for (const p of pts) if (!data.length || data[data.length - 1].time < sec(p.t)) data.push({ time: sec(p.t), value: p.p });
      s.setData(data);
    };
    r.pairs.forEach((pr, k) => {
      const color = CYCLE_COLORS[k % CYCLE_COLORS.length];
      waveLine(pr.imp.points, color, false);
      pr.imp.points.forEach((p, j) => markers.push({ time: sec(p.t), position: p.type === "H" ? "aboveBar" : "belowBar", color, shape: "circle", text: `W${j}`, size: 0.6 }));
      if (pr.abc) {
        waveLine(pr.abc.points, color, true);
        pr.abc.points.slice(1).forEach((p, j) => markers.push({ time: sec(p.t), position: p.type === "H" ? "aboveBar" : "belowBar", color, shape: "square", text: ["A", "B", pr.abc.complete ? "C" : "C?"][j], size: 0.6 }));
      }
    });
    markers.sort((a, b) => a.time - b.time);
    candles.setMarkers(markers);

    const sig = r.signal;
    if (sig.points) {
      const fib = r.fibs[sig.cycle], imp = r.pairs[sig.cycle].imp;
      const line = (price, color, title, style = LW.LineStyle.Solid, width = 1) =>
        candles.createPriceLine({ price, color, lineWidth: width, lineStyle: style, axisLabelVisible: true, title });
      fib.retracements.forEach((x) => line(x.level, css("--fib"), `${(x.r * 100).toFixed(1)}%`));
      fib.projections.forEach((x) => line(x.level, css("--proj"), `C=${x.x}·A`, LW.LineStyle.Dashed));
      // Zielzonen als halbtransparente Fläche ab W5 (Start der Korrektur) bis zum rechten Rand
      const startT = sec(imp.points[5].t);
      fib.zones.forEach((zn, i) => candles.attachPrimitive(
        new ZoneBand(zn.lo, zn.hi, startT, css("--zone"), i === 0 ? 0.22 : 0.12,
                     `Zone ${i + 1}`)));
      line(sig.trigger.p, css("--trig"), "Bestätigung", LW.LineStyle.LargeDashed, 2);
      line(imp.points[0].p, css("--st-invalid"), "W0", LW.LineStyle.Solid, 2);
    }
    // Startausschnitt: letzter Zyklus bis heute
    const n = r.df.t.length;
    const from = sig.points ? Math.max(0, r.pairs[sig.cycle].imp.points[0].i - 8) : Math.max(0, n - 200);
    chart.timeScale().setVisibleLogicalRange({ from, to: n + 4 });

    // RSI
    const rsiChart = LW.createChart($("rsi"), { ...base, timeScale: { ...base.timeScale, visible: false } });
    charts.push(rsiChart);
    const rsiS = rsiChart.addLineSeries({ color: css("--ink"), lineWidth: 1, priceLineVisible: false, lastValueVisible: true,
      priceFormat: { type: "price", precision: 0, minMove: 1 } });
    rsiS.setData(r.df.t.map((t, i) => (Number.isFinite(sig.rsi[i]) ? { time: sec(t), value: sig.rsi[i] } : { time: sec(t) })));
    rsiS.createPriceLine({ price: 70, color: css("--st-invalid"), lineWidth: 1, lineStyle: LW.LineStyle.Dotted, axisLabelVisible: false });
    rsiS.createPriceLine({ price: 30, color: css("--st-confirmed"), lineWidth: 1, lineStyle: LW.LineStyle.Dotted, axisLabelVisible: false });
    if (sig.points) {
      const div = sig.rules[2].ok, mc = css(div ? "--st-confirmed" : "--st-invalid");
      rsiS.setMarkers([sig.points.A, sig.points.C].sort((a, b) => a.t - b.t).map((p, j) => ({
        time: sec(p.t), position: "belowBar", color: mc, shape: "circle", size: 0.6, text: p === sig.points.A ? "A" : "C",
      })));
    }
    // beide Charts synchron scrollen
    let syncing = false;
    const sync = (src, dst) => src.timeScale().subscribeVisibleLogicalRangeChange((rg) => {
      if (syncing || !rg) return;
      syncing = true; dst.timeScale().setVisibleLogicalRange(rg); syncing = false;
    });
    sync(chart, rsiChart); sync(rsiChart, chart);
    rsiChart.timeScale().setVisibleLogicalRange({ from, to: n + 4 });
  }

  $("refresh").addEventListener("click", loadAll);
  try {
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { renderCoins(); renderDetail(); });
  } catch {}
  window.addEventListener("unhandledrejection", (e) => {
    $("stamp").textContent = "Fehler: " + (e.reason && e.reason.message ? e.reason.message : e.reason);
  });
  const fromHash = SYMBOLS.find((s) => "#" + s.split("/")[0].toLowerCase() === location.hash);
  if (fromHash) current = fromHash;
  renderCoins();
  loadAll();
}
