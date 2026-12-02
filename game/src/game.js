// Dustline GP — the race itself: states, laps, positions, particles, the
// nitro pickups, and what happens when the flag drops and when it falls.
import { CARS, RACE, TRACK, clamp, makeRng } from './config.js';
import { Track } from './track.js';
import { makeCar, stepCar, advanceProgress, collideCars } from './physics.js';
import { driveAI } from './ai.js';
import { Renderer } from './render.js';
import { SoundEngine } from './audio.js';

export const STATES = { TITLE: 'title', COUNTDOWN: 'countdown', RACING: 'racing', FINISHED: 'finished' };

export class Race {
  constructor(canvas, opts = {}) {
    this.seed = opts.seed ?? (Date.now() % 2147483647);
    this.rng = makeRng(this.seed);
    this.autoplay = !!opts.autoplay; // test aid: the player car drives itself
    this.handicap = opts.handicap ?? 1; // test aid: player top-speed scale
    this.track = new Track();
    this.renderer = new Renderer(canvas, this.track, this.rng);
    this.sound = new SoundEngine();
    this.state = STATES.TITLE;
    this.cars = [];
    this.player = null;
    this.raceTime = 0;
    this.countdown = 0;
    this.countdownBeep = 4;
    this.lapTimes = [];
    this.bestLap = null;
    this.message = null;
    this.messageTimer = 0;
    this.particles = [];
    this.nitroActive = this.track.nitroSpots.map(() => true);
    this.nitroLap = 1;
    this.finishGrace = 0;
    this.results = null;
    this.paused = false;
    this.resetGrid();
  }

  resetGrid() {
    this.cars = CARS.map((def, i) => {
      const pose = this.track.gridPose(i);
      const car = makeCar(def, pose);
      if (car.isPlayer) car.topScale = this.handicap;
      // Search hint from the grid pose, so the first road query starts on
      // the right stretch of track instead of at sample 0.
      car.prevIndex = this.track.indexAt(pose.s);
      return car;
    });
    this.player = this.cars.find((c) => c.isPlayer);
    this.raceTime = 0;
    this.countdown = RACE.countdownSeconds;
    this.countdownBeep = 4;
    this.lapTimes = [];
    this.bestLap = null;
    this.message = null;
    this.messageTimer = 0;
    this.particles = [];
    this.nitroActive = this.track.nitroSpots.map(() => true);
    this.nitroLap = 1;
    this.finishGrace = 0;
    this.results = null;
    this.paused = false;
    // Camera starts on the grid.
    this.renderer.cam.x = this.player.x;
    this.renderer.cam.y = this.player.y;
    this.renderer.cam.zoom = 0.92;
  }

  start() {
    this.resetGrid();
    this.state = STATES.COUNTDOWN;
    // Note: sound is unlocked by the first user gesture (Input.onFirstGesture),
    // never here — creating an AudioContext without a gesture only warns.
  }

  positionOf(car) {
    const ordered = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.u - a.u;
    });
    return ordered.indexOf(car) + 1;
  }

  formatTime(t) {
    if (t == null) return '--:--.---';
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    const ms = Math.floor((t * 1000) % 1000);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  }

  showMessage(text, seconds = 2.2) {
    this.message = text;
    this.messageTimer = seconds;
  }

  // ---- per-frame update ------------------------------------------------------
  update(dt, input) {
    if (this.paused) return;
    if (this.results) return; // race over: the results screen owns the frame
    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.message = null;
    }
    if (this.state === STATES.TITLE) {
      // Idle camera drift over the grid while the title shows.
      this.renderer.cam.x = this.player.x + Math.sin(performance.now() / 2600) * 60;
      this.renderer.cam.y = this.player.y;
      this.updateParticles(dt);
      return;
    }
    if (this.state === STATES.COUNTDOWN) {
      this.countdown -= dt;
      const beepAt = Math.ceil(this.countdown);
      if (beepAt < this.countdownBeep && beepAt >= 0) {
        this.countdownBeep = beepAt;
        this.sound.countdown(beepAt === 0);
      }
      if (this.countdown <= 0) {
        this.state = STATES.RACING;
        this.showMessage('GO!', 1.1);
      }
      this.updateParticles(dt);
      return;
    }

    // RACING or FINISHED (rivals still running to the line).
    // Two physics substeps per update: at top speed a car moves ~25 px a
    // step, and two cars closing head-on could pass through each other
    // between contact checks; a substep halves that closing distance.
    this.raceTime += dt;
    const events = [];
    const subDt = dt / 2;
    let playerFinishedStep = false;
    for (let sub = 0; sub < 2; sub++) {
      const stepT0 = this.raceTime - dt + sub * subDt;
      for (const car of this.cars) {
        if (car.finished) {
          this.coastCar(car, subDt);
          continue;
        }
        let drive;
        if (car.isPlayer) {
          if (this.state === STATES.FINISHED || this.autoplay) {
            drive = driveAI(car, this, subDt);
            if (drive.boost) this.useNitro(car);
          } else {
            drive = input.drive();
            // Nitro spends one charge per Space press, not per held frame.
            if (input.hit('Space')) this.useNitro(car);
          }
        } else {
          drive = driveAI(car, this, subDt);
          if (drive.boost) this.useNitro(car);
        }
        const prevS = car.s;
        const near = stepCar(car, drive, subDt, this.track, events);
        advanceProgress(car, near, this.track, subDt);
        this.advanceGates(car, prevS, stepT0, subDt);
        if (this.checkLap(car)) playerFinishedStep = true;
        this.checkNitro(car);
        if (car.drifting) {
          this.renderer.addSkid(car);
          this.spawnSmoke(car, 1);
        }
        if (car.offTrack && Math.hypot(car.vx, car.vy) > 200) this.spawnDust(car, 1);
        if (car.boostTimer > 0 || car.nitroTimer > 0) this.spawnFlame(car, 1);
      }
      collideCars(this.cars, events);
    }
    this.handleEvents(events);
    this.renderer.fadeSkids(dt);
    this.updateParticles(dt);

    // The player's own sound follows the player's car.
    const p = this.player;
    this.sound.update(
      clamp(Math.hypot(p.vx, p.vy) / 700, 0, 1),
      this.state === STATES.RACING && !this.autoplay ? (input.down('ArrowUp') || input.down('KeyW') ? 1 : 0) : 0.6,
      p.drifting,
      this.state === STATES.RACING,
    );

    // Announce the player's finish only after every car in the step has
    // been checked, so a rival crossing in the same step is ranked on its
    // interpolated crossing time, not on roster order.
    if (playerFinishedStep) {
      const pos = this.positionOf(this.player);
      this.showMessage(pos === 1 ? 'YOU WIN!' : `P${pos} — FINISH`, 3);
    }

    // After the player finishes, rivals get a grace period, then results.
    if (this.state === STATES.FINISHED) {
      this.finishGrace += dt;
      const allDone = this.cars.every((c) => c.finished);
      if (allDone || this.finishGrace > RACE.finishGraceSeconds) {
        this.buildResults();
      }
    }
  }

  useNitro(car) {
    if (car.nitro > 0 && car.nitroTimer <= 0 && car.boostTimer <= 0) {
      car.nitro -= 1;
      car.nitroTimer = 1.3;
      this.sound.boost();
    }
  }

  // A finished car coasts on, bleeding speed, instead of parking on the
  // racing line: it stays out of the way without freezing mid-track.
  coastCar(car, dt) {
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    const d = Math.exp(-0.9 * dt);
    car.vx *= d;
    car.vy *= d;
    if (car.boostTimer > 0) car.boostTimer -= dt;
    if (car.nitroTimer > 0) car.nitroTimer -= dt;
  }

  // Checkpoint gates: a lap only counts when the car crosses the gates in
  // order (1..7) and then the finish line forward. `u` alone cannot prove
  // that — a projection jump or a cut across the infield can move it. The
  // gates are TRACK.gates checkpoints, evenly spaced around the loop.
  advanceGates(car, prevS, stepT0, dt) {
    const track = this.track;
    const len = track.length;
    let m = car.s - prevS;
    if (m > len / 2) m -= len;
    if (m < -len / 2) m += len;
    if (m === 0) return;
    const base = prevS;
    // At most one gate per substep: gates sit ~1100 px apart, a substep
    // moves under 30 px.
    for (let k = 0; k < TRACK.gates; k++) {
      let g = track.gateS(k);
      // Normalize to the copy of the loop nearest `base`: the old
      // [base, base+len) form pushed a gate just below base up by a full
      // lap, so a backward crossing could never match the backward check
      // and reversing could not un-do a gate.
      while (g - base > len / 2) g -= len;
      while (g - base <= -len / 2) g += len;
      let crossed = 0;
      if (m > 0 && g > base && g <= base + m) crossed = 1;
      else if (m < 0 && g < base && g >= base + m) crossed = -1;
      if (!crossed) continue;
      const frac = (g - base) / m; // fraction of the substep at the crossing
      if (crossed > 0) this.onGateForward(car, k, stepT0 + frac * dt);
      else this.onGateBackward(car, k);
      return;
    }
  }

  onGateForward(car, k, crossTime) {
    if (k === 0) {
      if (!car.started) {
        // First time over the line: the race starts, no lap yet.
        car.started = true;
        car.nextGate = 1;
        return;
      }
      if (car.nextGate !== 0) return; // cut the course: no lap
      car.nextGate = 1;
      car.lineCrossed = true;
      car.crossTime = crossTime;
      return;
    }
    if (k === car.nextGate) {
      car.nextGate = k === TRACK.gates - 1 ? 0 : k + 1;
    }
  }

  onGateBackward(car, k) {
    // Reversing back over a gate un-does that checkpoint.
    if (k === 0) {
      if (car.started && car.nextGate === 1) {
        car.started = false;
        car.nextGate = 0;
      }
      return;
    }
    if (car.nextGate === k + 1 || (k === TRACK.gates - 1 && car.nextGate === 0)) {
      car.nextGate = k;
    }
  }

  // Consumes a valid lap-completing crossing (set by advanceGates). Returns
  // true when the player finished on this step. Lap and finish times use
  // the interpolated crossing time, so two cars finishing in one step are
  // ordered by when they actually crossed, not by roster order.
  checkLap(car) {
    if (!car.lineCrossed) return false;
    car.lineCrossed = false;
    const crossTime = car.crossTime ?? this.raceTime;
    const lapTime = crossTime - car.lapStart;
    car.lapStart = crossTime;
    car.lap += 1;
    if (car.isPlayer) {
      this.lapTimes.push(lapTime);
      if (!this.bestLap || lapTime < this.bestLap) this.bestLap = lapTime;
      if (car.lap === RACE.laps) this.showMessage('FINAL LAP', 2.4);
      else if (car.lap <= RACE.laps) this.showMessage(`LAP ${car.lap}`, 1.4);
    }
    if (car.lap > RACE.laps && !car.finished) {
      car.finished = true;
      car.finishTime = crossTime;
      if (car.isPlayer) {
        this.state = STATES.FINISHED;
        this.finishGrace = 0;
        this.sound.fanfare();
        return true;
      }
    }
    // Nitro spots come back every lap.
    if (car.isPlayer && car.lap > this.nitroLap) {
      this.nitroLap = car.lap;
      this.nitroActive = this.track.nitroSpots.map(() => true);
    }
    return false;
  }

  checkNitro(car) {
    if (car.finished) return;
    for (let i = 0; i < this.track.nitroSpots.length; i++) {
      if (!this.nitroActive[i]) continue;
      const spot = this.track.nitroSpots[i];
      const p = this.track.pointAt(spot.s);
      const nx = -Math.sin(p.angle);
      const ny = Math.cos(p.angle);
      const x = p.x + nx * spot.side * this.track.halfWidth;
      const y = p.y + ny * spot.side * this.track.halfWidth;
      if (Math.hypot(car.x - x, car.y - y) < 36 && car.nitro < 2) {
        car.nitro += 1;
        this.nitroActive[i] = false;
        if (car.isPlayer) {
          this.sound.pickup();
          this.showMessage('NITRO +1 — SPACE TO USE', 1.6);
        }
      }
    }
  }

  handleEvents(events) {
    for (const e of events) {
      if (e.type === 'scrape') {
        this.sound.thud(e.strength);
        this.renderer.cam.shake = Math.max(this.renderer.cam.shake, e.strength * 0.6);
        this.spawnSparks(e.car, 6);
      } else if (e.type === 'bump') {
        this.sound.thud(e.strength);
        this.renderer.cam.shake = Math.max(this.renderer.cam.shake, e.strength * 0.5);
      } else if (e.type === 'boost') {
        if (e.car.isPlayer) this.sound.boost();
      }
    }
  }

  // ---- particles -------------------------------------------------------------
  spawnSmoke(car, n) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: car.x - Math.cos(car.angle) * 18 + (this.rng() - 0.5) * 14,
        y: car.y - Math.sin(car.angle) * 18 + (this.rng() - 0.5) * 14,
        vx: (this.rng() - 0.5) * 20,
        vy: (this.rng() - 0.5) * 20 - 12,
        size: 5 + this.rng() * 6,
        life: 0.7,
        maxLife: 0.7,
        alpha: 0.5,
        color: '#d8d8d8',
      });
    }
  }

  spawnDust(car, n) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: car.x + (this.rng() - 0.5) * 30,
        y: car.y + (this.rng() - 0.5) * 30,
        vx: (this.rng() - 0.5) * 30,
        vy: (this.rng() - 0.5) * 30,
        size: 4 + this.rng() * 5,
        life: 0.5,
        maxLife: 0.5,
        alpha: 0.55,
        color: '#b98d5e',
      });
    }
  }

  spawnFlame(car, n) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: car.x - Math.cos(car.angle) * 26 + (this.rng() - 0.5) * 8,
        y: car.y - Math.sin(car.angle) * 26 + (this.rng() - 0.5) * 8,
        vx: -Math.cos(car.angle) * 60,
        vy: -Math.sin(car.angle) * 60,
        size: 4 + this.rng() * 4,
        life: 0.25,
        maxLife: 0.25,
        alpha: 0.9,
        color: this.rng() > 0.5 ? '#ff9d00' : '#ffe14d',
      });
    }
  }

  spawnSparks(car, n) {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: car.x + (this.rng() - 0.5) * 20,
        y: car.y + (this.rng() - 0.5) * 20,
        vx: (this.rng() - 0.5) * 260,
        vy: (this.rng() - 0.5) * 260,
        size: 2 + this.rng() * 2,
        life: 0.35,
        maxLife: 0.35,
        alpha: 1,
        color: '#ffd94d',
      });
    }
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 420) this.particles.splice(0, this.particles.length - 420);
  }

  buildResults() {
    const ordered = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.u - a.u;
    });
    this.results = {
      order: ordered.map((c) => ({ name: c.name, color: c.color, time: c.finishTime, isPlayer: c.isPlayer })),
      playerPosition: ordered.indexOf(this.player) + 1,
      totalTime: this.player.finishTime,
      lapTimes: [...this.lapTimes],
      bestLap: this.bestLap,
    };
    this.state = STATES.FINISHED;
    this.sound.update(0, 0, false, false);
  }

  draw() {
    this.renderer.draw({
      player: this.player,
      cars: this.cars,
      particles: this.particles,
      race: this,
      countdown: this.state === STATES.COUNTDOWN ? this.countdown : 0,
    });
  }
}
