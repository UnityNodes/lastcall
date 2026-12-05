const SOON = 120;

export const lastCallPassed = (deadline, now = Date.now() / 1000) => !!deadline && deadline < now;

export function lastCallState(deadline, now) {
  if (!deadline) return { label: 'Last call', text: '—', tone: '' };
  const left = Math.floor(deadline - now);
  if (lastCallPassed(deadline, now)) return { label: 'Last call', text: 'passed', tone: 'neg' };
  const text = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return { label: 'Last call in', text, tone: left < SOON ? 'warn' : 'pos' };
}

export function runLastCall(root, getDeadline) {
  if (!root) return;
  const label = root.querySelector('.k');
  const value = root.querySelector('.v');
  const tick = () => {
    const s = lastCallState(getDeadline(), Date.now() / 1000);
    label.textContent = s.label;
    value.innerHTML = `<b class="${s.tone}">${s.text}</b>`;
  };
  tick();
  setInterval(tick, 1000);
}
