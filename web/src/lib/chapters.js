export function activeChapter(starts, t) {
  if (!Number.isFinite(t)) return 0;
  let at = 0;
  starts.forEach((s, i) => { if (t >= s) at = i; });
  return at;
}

export function clock(sec) {
  const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
