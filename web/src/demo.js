import { mountHeader } from './lib/header.js';
import { activeChapter, clock } from './lib/chapters.js';

mountHeader('Demo');

const vid = document.getElementById('vid');
const player = document.getElementById('player');
const rows = [...document.querySelectorAll('#chapters button')];
const starts = rows.map((b) => Number(b.dataset.t));
const out = document.getElementById('clock');

const start = () => { player.classList.add('started'); vid.play().catch(() => {}); };
document.getElementById('play').addEventListener('click', start);
vid.addEventListener('play', () => player.classList.add('started'));

rows.forEach((b, i) => b.addEventListener('click', () => { vid.currentTime = starts[i]; start(); }));

const paint = () => {
  const on = activeChapter(starts, vid.currentTime);
  rows.forEach((b, i) => b.classList.toggle('on', i === on));
  out.textContent = `${clock(vid.currentTime)} / ${clock(vid.duration || 103.99)}`;
};
vid.addEventListener('timeupdate', paint);
vid.addEventListener('loadedmetadata', paint);
paint();
