// Number and time formatting. Amounts < 1 USDC: exactly 4 decimals; ≥ 1: 2 decimals.
const usdc = (x) => (x == null || isNaN(x) ? '—' : Math.abs(x) < 1 ? x.toFixed(4) : x.toFixed(2));
export const signed = (x) => (x >= 0 ? '+' : '−') + usdc(Math.abs(x));
export const money = (x) => (x == null || isNaN(x) ? '—' : (x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2));
export const pct = (x, d = 1) => (x == null || isNaN(x) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d) + '%');
export const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');

export function left(sec) {
  if (sec <= 0) return '0m';
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(Math.floor(sec % 60)).padStart(2, '0')}s`;
}

export const floorQty = (x) => Math.floor(Math.round(x * 1e6) / 1000) / 1000;

export function parseNum(s) {
  let t = String(s ?? '').trim().replace(/[\s_]/g, '');
  if (t.includes('.')) t = t.replace(/,/g, '');
  else if (/^\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, '');
  else t = t.replace(',', '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

export const exactPrice = (x) => String(Number(x.toFixed(6)));

export const esc =(s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
