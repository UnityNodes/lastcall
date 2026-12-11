export const DOWN_AFTER = 2;

export function nextRpcHealth(prev, ok) {
  if (ok) return { fails: 0, down: false };
  const fails = (prev?.fails ?? 0) + 1;
  return { fails, down: fails >= DOWN_AFTER };
}

export function remoteOrder(count, current, switchedAt, nowMs, preferBackMs) {
  const start = current !== 0 && nowMs - switchedAt >= preferBackMs ? 0 : current;
  return Array.from({ length: count }, (_, i) => (start + i) % count);
}
