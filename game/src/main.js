// Dustline GP — bootstrap: the game loop, the DOM menus, and the deterministic
// screenshot scenes (?shot=start|play|boost|end) the maker uses for the
// entry's screenshots. Test aids: ?autoplay=1 drives the player car,
// ?handicap=0.6 scales its top speed, ?seed=N fixes the random draws.
import { Race, STATES } from './game.js';
import { Input } from './input.js';
import { VIEW, makeRng } from './config.js';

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
  resultsShown = false;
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
  // Fixed scene clock and seeded visual randomness: the same URL always
  // renders the same frame.
  race.renderer.sceneTime = 0;
  race.renderer.sceneRng = makeRng(12345);
  if (shot === 'start') {
    race.state = STATES.TITLE;
    show(titleEl, true);
    show(resultsEl, false);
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
    race.player.started = true;
    race.player.nextGate = 2;
    race.player.boostTimer = 0.7;
  }
  const dt = 1 / 60;
  for (let i = 0; i < steps; i++) race.update(dt, input);
  if (shot === 'boost') {
    // Re-apply the boost at freeze time: the 0.7 s set before the setup
    // run expired long ago, so the frozen frame must show an active boost.
    // The player's earned progress is kept: rewinding u to the pad would
    // drop it to last place in the frozen frame.
    const keepU = race.player.u;
    const pad = race.track.pads[0];
    const p = race.track.pointAt(pad.at - 10);
    race.player.x = p.x;
    race.player.y = p.y;
    race.player.angle = p.angle;
    race.player.vx = Math.cos(p.angle) * 700;
    race.player.vy = Math.sin(p.angle) * 700;
    race.player.u = Math.max(keepU, pad.at - 10);
    race.player.s = pad.at - 10;
    race.player.prevIndex = p.index;
    race.player.started = true;
    race.player.nextGate = 2;
    race.player.boostTimer = 0.7;
    race.player.nitroTimer = 0;
    for (let i = 0; i < 3; i++) race.update(dt, input);
  }
  race.state = STATES.RACING;
}

// ---- main loop ---------------------------------------------------------------
// Fixed simulation step with bounded catch-up: the race clock and the
// physics run at 60 Hz whatever the frame rate does, so a slow machine
// cannot slow the race down (and a burst of catch-up steps is capped).
const STEP = 1 / 60;
let last = performance.now();
let acc = 0;
let resultsShown = false;

function frame(now) {
  const elapsed = Math.min((now - last) / 1000, 0.25);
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
  if (!race.paused) {
    acc += elapsed;
    let steps = 0;
    while (acc >= STEP && steps < 5) {
      race.update(STEP, input);
      acc -= STEP;
      steps++;
    }
    if (steps === 5) acc = 0; // drop the backlog rather than spiral
  } else {
    // Pausing returns before the sound update, so fade the engine and
    // skid here; the next racing frame restores them.
    race.sound.update(0, 0, false, false);
  }
  race.draw();
  input.endFrame();
  if (race.results && !resultsShown) {
    resultsShown = true;
    renderResults();
    show(resultsEl, true);
  }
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
