// Dustline GP — bootstrap: the game loop, the DOM menus, and the deterministic
// screenshot scenes (?shot=start|play|boost|end) the maker uses for the
// entry's screenshots. Test aids: ?autoplay=1 drives the player car,
// ?handicap=0.6 scales its top speed, ?seed=N fixes the random draws.
import { Race, STATES } from './game.js';
import { Input } from './input.js';
import { VIEW } from './config.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const race = new Race(canvas, {
  seed: Number(params.get('seed') ?? 7),
  autoplay: params.get('autoplay') === '1',
  handicap: Number(params.get('handicap') ?? 1),
});
const input = new Input();
input.onFirstGesture = () => race.sound.unlock();

// Live state for play-testing and automated checks (read-only from outside).
window.__race = race;
window.__input = input;

const titleEl = document.getElementById('title');
const resultsEl = document.getElementById('results');
const pausedEl = document.getElementById('paused');
const toastEl = document.getElementById('toast');

function show(el, on) {
  el.classList.toggle('hidden', !on);
}

function toast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 1600);
}

function ordinal(n) {
  return n + (['th', 'st', 'nd', 'rd'][n] ?? 'th');
}

function renderResults() {
  const r = race.results;
  const won = r.playerPosition === 1;
  document.getElementById('result-title').textContent = won ? '🏆 YOU WIN!' : `P${r.playerPosition} — RACE OVER`;
  document.getElementById('result-time').textContent = `Total ${race.formatTime(r.totalTime)}  ·  Best lap ${race.formatTime(r.bestLap)}`;
  const rows = r.order.map((c, i) => {
    const t = c.time != null ? race.formatTime(c.time) : 'DNF';
    const you = c.isPlayer && c.name !== 'YOU' ? ' — YOU' : '';
    return `<div class="row${c.isPlayer ? ' you' : ''}"><span class="pos">${ordinal(i + 1)}</span><span class="chip" style="background:${c.color}"></span><span class="nm">${c.name}${you}</span><span class="tm">${t}</span></div>`;
  }).join('');
  document.getElementById('result-rows').innerHTML = rows;
  const laps = r.lapTimes.map((t, i) => `Lap ${i + 1}: ${race.formatTime(t)}`).join('  ·  ');
  document.getElementById('result-laps').textContent = laps;
}

function startRace() {
  race.start();
  show(titleEl, false);
  show(resultsEl, false);
  show(pausedEl, false);
}

document.getElementById('start-btn').addEventListener('click', startRace);
document.getElementById('again-btn').addEventListener('click', startRace);
document.getElementById('resume-btn').addEventListener('click', () => {
  race.paused = false;
  show(pausedEl, false);
});
document.getElementById('restart-btn').addEventListener('click', () => {
  race.paused = false;
  startRace();
});
document.getElementById('mute-btn').addEventListener('click', () => {
  race.sound.setMuted(!race.sound.muted);
  document.getElementById('mute-btn').textContent = race.sound.muted ? 'SOUND: OFF' : 'SOUND: ON';
  toast(race.sound.muted ? 'Sound off' : 'Sound on');
});

// ---- deterministic screenshot scenes ---------------------------------------
// Each scene runs the simulation a fixed number of steps from the seeded
// start, then freezes: the same URL always renders the same frame.
const SHOT_STEPS = { start: 0, play: 60 * 9, boost: 60 * 6, end: 0 };

function setupShot(shot) {
  if (shot === 'start') {
    race.state = STATES.TITLE;
    return;
  }
  if (shot === 'end') {
    // A finished race: player first, 1:01.400, best lap 14.8s.
    race.start();
    race.state = STATES.FINISHED;
    race.raceTime = 61.4;
    race.lapTimes = [16.9, 15.2, 14.8, 14.5];
    race.bestLap = 14.5;
    const order = [race.player, ...race.cars.filter((c) => !c.isPlayer)];
    order.forEach((c, i) => {
      c.finished = true;
      c.finishTime = 61.4 + i * 2.4;
      c.lap = 5;
      // Park the cars just past the line, as a real finish would leave them.
      const s = race.track.length - 120 - i * 70;
      const p = race.track.pointAt(s);
      c.x = p.x;
      c.y = p.y;
      c.angle = p.angle;
      c.s = s;
      c.u = 4 * race.track.length - 120 - i * 70;
    });
    race.buildResults();
    renderResults();
    show(titleEl, false);
    show(resultsEl, true);
    return;
  }
  // play / boost: a race in progress, cars spread through the field.
  // The player car drives itself for the setup steps, so the shot shows
  // a race, not a parked car being shoved off the road by the pack.
  race.autoplay = true;
  race.start();
  race.state = STATES.RACING;
  race.countdown = 0;
  const steps = SHOT_STEPS[shot] ?? 60 * 9;
  if (shot === 'boost') {
    // Put the player on the first boost pad, leading the race.
    const pad = race.track.pads[0];
    const p = race.track.pointAt(pad.at - 30);
    race.player.x = p.x;
    race.player.y = p.y;
    race.player.angle = p.angle;
    race.player.vx = Math.cos(p.angle) * 560;
    race.player.vy = Math.sin(p.angle) * 560;
    race.player.u = pad.at - 30;
    race.player.s = pad.at - 30;
    race.player.prevIndex = p.index;
    race.player.boostTimer = 0.7;
  }
  const dt = 1 / 60;
  for (let i = 0; i < steps; i++) race.update(dt, input);
  race.state = STATES.RACING;
}

// ---- main loop ---------------------------------------------------------------
let last = performance.now();
let resultsShown = false;

function frame(now) {
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;
  if (input.hit('Enter') && (race.state === STATES.TITLE || race.results)) startRace();
  if (input.hit('KeyR') && race.state !== STATES.TITLE) startRace();
  if (input.hit('KeyP') && race.state === STATES.RACING) {
    race.paused = !race.paused;
    show(pausedEl, race.paused);
  }
  if (input.hit('KeyM')) {
    race.sound.setMuted(!race.sound.muted);
    toast(race.sound.muted ? 'Sound off' : 'Sound on');
  }
  race.update(dt, input);
  race.draw();
  input.endFrame();
  if (race.results && !resultsShown) {
    resultsShown = true;
    renderResults();
    show(resultsEl, true);
  }
  if (race.results) resultsShown = true;
  requestAnimationFrame(frame);
}

const shot = params.get('shot');
if (shot && SHOT_STEPS[shot] !== undefined) {
  setupShot(shot);
  if (shot !== 'end') {
    // One frozen frame: deterministic, no loop needed.
    race.draw();
    window.__shotReady = true;
  } else {
    race.draw();
    window.__shotReady = true;
  }
} else {
  show(titleEl, true);
  requestAnimationFrame(frame);
}
