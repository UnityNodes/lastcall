// Tab icon: the Vita phoenix fades in on load.
const S = 64;
let ctx, link, img, alpha = 1;

function ensure() {
  if (ctx) return true;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  ctx = c.getContext('2d');
  if (!ctx) return false;
  document.querySelectorAll('link[rel~="icon"]').forEach((l) => l.remove());
  link = document.createElement('link');
  link.rel = 'icon';
  link.type = 'image/png';
  document.head.appendChild(link);
  return true;
}

function render() {
  if (!ensure() || !img || !img.complete) return;
  const g = ctx;
  g.clearRect(0, 0, S, S);
  g.globalAlpha = alpha;
  const k = 0.86 + 0.14 * alpha;
  const w = S * k, h = S * k;
  g.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
  g.globalAlpha = 1;
  link.href = g.canvas.toDataURL('image/png');
}

export function initFavicon() {
  if (!ensure()) return;
  img = new Image();
  img.src = '/logo-128.png';
  img.onload = () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { alpha = 1; render(); return; }
    const t0 = performance.now(), D = 700;
    alpha = 0;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / D);
      alpha = 1 - Math.pow(1 - k, 3);
      render();
      if (k < 1) setTimeout(() => requestAnimationFrame(step), 40);
    };
    requestAnimationFrame(step);
  };
}
