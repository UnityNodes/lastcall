export const DOWN_AFTER = 2;

export function nextRpcHealth(prev, ok) {
  if (ok) return { fails: 0, down: false };
  const fails = (prev?.fails ?? 0) + 1;
  return { fails, down: fails >= DOWN_AFTER };
}
