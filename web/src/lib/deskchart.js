// Shared candlestick chart for the Spot and Perp terminals. Wraps lightweight-charts,
// reads the bot's candles.json, and offers the 1D–1Y timeframe switch. Both pages
// mount one and call setMarket()/refresh(); the chart owns its own state.
import { createChart, CandlestickSeries } from 'lightweight-charts';
import { onTheme } from './theme.js';

const V = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const money = (x) => (x == null || isNaN(x) ? '—' : '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const TF_FALLBACK = [
  { k: '1D', src: 'i', bars: 78 }, { k: '1W', src: 'i', bars: 0 },
  { k: '1M', src: 'd', bars: 22 }, { k: '3M', src: 'd', bars: 66 }, { k: '1Y', src: 'd', bars: 0 },
];

export function mountChart(sel = {}) {
  const pick = (s) => (s ? document.querySelector(s) : null);
  const chartEl = pick(sel.chart || '#chart');
  const tfEl = pick(sel.tfs || '#tfs');
  const symEl = pick(sel.sym || '#chSym');
  const lastEl = pick(sel.last || '#chLast');
  const chgEl = pick(sel.chg || '#chChg');
  const ohlcEl = pick(sel.ohlc || '#chOhlc');
  const emptyEl = pick(sel.empty || '#chEmpty');
  if (!chartEl) return { setMarket() {}, refresh() {} };

  let cj = {}, tk = null, symbol = '', tf = '1D';
  let lastDrawn = { tk: null, updated: null, tf: null };

  const colors = () => ({
    autoSize: true,
    layout: { background: { type: 'solid', color: 'transparent' }, textColor: V('--ink-3'), fontFamily: 'Geist Mono', fontSize: 11 },
    grid: { vertLines: { visible: false }, horzLines: { color: V('--s2') } },
    crosshair: { mode: 0, vertLine: { color: V('--s4'), labelBackgroundColor: V('--s3') }, horzLine: { color: V('--s4'), labelBackgroundColor: V('--s3') } },
    rightPriceScale: { borderColor: V('--line'), scaleMargins: { top: 0.12, bottom: 0.1 } },
    timeScale: { borderColor: V('--line'), timeVisible: true, secondsVisible: false, rightOffset: 4 },
    localization: { priceFormatter: (p) => '$' + p.toFixed(2) },
  });
  const sColors = () => ({ upColor: V('--pos'), downColor: V('--neg'), wickUpColor: V('--pos'), wickDownColor: V('--neg'), borderVisible: false });

  const chart = createChart(chartEl, colors());
  const series = chart.addSeries(CandlestickSeries, sColors());
  chart.subscribeCrosshairMove((p) => {
    const d = p.seriesData && p.seriesData.get(series);
    if (ohlcEl) ohlcEl.textContent = d ? `O ${d.open.toFixed(2)}  H ${d.high.toFixed(2)}  L ${d.low.toFixed(2)}  C ${d.close.toFixed(2)}` : '';
  });
  onTheme(() => { chart.applyOptions(colors()); series.applyOptions(sColors()); });

  const tfList = () => (cj.tf && cj.tf.length ? cj.tf : TF_FALLBACK);
  const curTf = () => tfList().find((t) => t.k === tf) || tfList()[0];
  function tfSeries() {
    const perTk = (cj.candles && cj.candles[tk]) || {};
    const t = curTf();
    let arr = Array.isArray(perTk) ? perTk : (perTk[t.src] || []); // tolerate old flat shape
    if (t.bars > 0 && arr.length > t.bars) arr = arr.slice(arr.length - t.bars);
    return arr;
  }
  function renderTf() {
    if (!tfEl) return;
    if (!tfList().some((t) => t.k === tf)) tf = tfList()[0].k;
    tfEl.innerHTML = tfList().map((t) => `<button data-tf="${t.k}"${t.k === tf ? ' class="on"' : ''}>${t.k}</button>`).join('');
  }
  if (tfEl) tfEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tf]'); if (!b) return;
    tf = b.dataset.tf; renderTf(); draw();
  });
  function closeBefore(firstBar) {
    const daily = (cj.candles && cj.candles[tk] && cj.candles[tk].d) || [];
    const day = (t) => Math.floor(t / 86400);
    for (let i = daily.length - 1; i >= 0; i--) if (day(daily[i][0]) < day(firstBar[0])) return daily[i][4];
    return firstBar[1];
  }
  function draw() {
    const raw = tfSeries();
    if (symEl) symEl.textContent = symbol;
    if (raw.length < 2) {
      chartEl.style.display = 'none'; if (emptyEl) emptyEl.hidden = false;
      if (lastEl) lastEl.textContent = ''; if (chgEl) chgEl.textContent = '';
      lastDrawn = { tk: null, updated: null, tf: null }; return;
    }
    chartEl.style.display = 'block'; if (emptyEl) emptyEl.hidden = true;
    if (lastDrawn.tk !== tk || lastDrawn.updated !== cj.updated || lastDrawn.tf !== tf) {
      series.setData(raw.map(([t, o, h, l, c]) => ({ time: t, open: o, high: h, low: l, close: c })));
      if (lastDrawn.tk !== tk || lastDrawn.tf !== tf) chart.timeScale().fitContent();
      lastDrawn = { tk, updated: cj.updated, tf };
    }
    const base = closeBefore(raw[0]), last = raw[raw.length - 1][4], chg = ((last - base) / base) * 100;
    if (lastEl) lastEl.textContent = money(last);
    if (chgEl) { chgEl.textContent = (chg >= 0 ? '+' : '−') + Math.abs(chg).toFixed(2) + '%'; chgEl.className = 'num ' + (chg >= 0 ? 'pos' : 'neg'); }
  }
  async function refresh() {
    try { const r = await fetch('/candles.json', { cache: 'no-store' }); if (r.ok) cj = await r.json(); } catch {}
    renderTf(); draw();
  }

  // Horizontal overlay lines (entry, liquidation, avg cost, SL/TP …). Pass the full set
  // each call; previous lines are cleared. lineStyle: 0 solid, 1 dotted, 2 dashed.
  let priceLines = [];
  function setLines(lines) {
    priceLines.forEach((pl) => { try { series.removePriceLine(pl); } catch {} });
    priceLines = (lines || []).filter((l) => l && l.price > 0 && isFinite(l.price)).map((l) => series.createPriceLine({
      price: l.price,
      color: l.color || V('--ink-3'),
      lineWidth: l.width || 1,
      lineStyle: l.style == null ? 2 : l.style,
      axisLabelVisible: true,
      title: l.title || '',
    }));
  }

  // Draggable overlay lines (stop-loss / take-profit). Each item {id,price,color,label}
  // gets a full-width price line plus a grab handle on the right edge the user drags
  // up/down; on release onCommit(id, newPrice) fires. Handles track their line every
  // frame (so they follow pan/zoom) unless being dragged. Pass the full set each call.
  let dragItems = [], dragWrap = null, dragRAF = 0, onDragCommit = null;
  const fmtP = (p) => '$' + p.toFixed(2);
  function ensureWrap() {
    if (dragWrap) return dragWrap;
    chartEl.style.position = 'relative';
    dragWrap = document.createElement('div');
    dragWrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3';
    chartEl.appendChild(dragWrap);
    return dragWrap;
  }
  function attachDrag(d) {
    d.handle.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      d.dragging = true;
      try { d.handle.setPointerCapture(e.pointerId); } catch {}
      const move = (ev) => {
        const rect = chartEl.getBoundingClientRect();
        let y = ev.clientY - rect.top;
        y = Math.max(0, Math.min(rect.height, y));
        const p = series.coordinateToPrice(y);
        if (p != null && p > 0) {
          d.price = p; d.line.applyOptions({ price: p });
          d.handle.textContent = `${d.label} ${fmtP(p)}`; d.handle.style.top = y + 'px';
        }
      };
      const up = () => {
        d.dragging = false;
        d.handle.removeEventListener('pointermove', move);
        d.handle.removeEventListener('pointerup', up);
        d.handle.removeEventListener('pointercancel', up);
        if (onDragCommit) onDragCommit(d.id, d.price);
      };
      d.handle.addEventListener('pointermove', move);
      d.handle.addEventListener('pointerup', up);
      d.handle.addEventListener('pointercancel', up);
    });
  }
  function startRAF() {
    if (dragRAF) return;
    const tick = () => {
      if (!dragItems.length) { dragRAF = 0; return; }
      for (const d of dragItems) {
        if (d.dragging) continue;
        const y = series.priceToCoordinate(d.price);
        if (y == null) { d.handle.style.display = 'none'; continue; }
        d.handle.style.display = ''; d.handle.style.top = y + 'px';
      }
      dragRAF = requestAnimationFrame(tick);
    };
    dragRAF = requestAnimationFrame(tick);
  }
  function setDraggable(items, onCommit) {
    onDragCommit = onCommit || onDragCommit;
    const wrap = ensureWrap();
    const ids = new Set((items || []).map((i) => i.id));
    dragItems = dragItems.filter((d) => {
      if (ids.has(d.id)) return true;
      d.handle.remove(); try { series.removePriceLine(d.line); } catch {}
      return false;
    });
    for (const it of items || []) {
      let d = dragItems.find((x) => x.id === it.id);
      if (!d) {
        const handle = document.createElement('div');
        handle.style.cssText = 'position:absolute;right:2px;transform:translateY(-50%);pointer-events:auto;cursor:ns-resize;'
          + 'font:600 10px Geist Mono,monospace;padding:1px 6px;border-radius:5px;white-space:nowrap;user-select:none;touch-action:none';
        wrap.appendChild(handle);
        const line = series.createPriceLine({ price: it.price, color: it.color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: it.label });
        d = { id: it.id, handle, line, price: it.price, label: it.label, dragging: false };
        attachDrag(d);
        dragItems.push(d);
      }
      if (!d.dragging) { d.price = it.price; d.line.applyOptions({ price: it.price, color: it.color, title: it.label }); }
      d.label = it.label;
      d.handle.textContent = `${it.label} ${fmtP(d.price)}`;
      d.handle.style.background = it.color; d.handle.style.color = '#07120b';
    }
    if (dragItems.length) startRAF();
  }

  return {
    setMarket(ticker, sym) { tk = ticker; symbol = sym || ticker; draw(); },
    refresh,
    setLines,
    setDraggable,
  };
}
