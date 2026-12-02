// Dustline GP — everything the eye sees. The track is painted once to an
// offscreen canvas (grass, asphalt, curbs, start line, boost pads, trees);
// each frame draws that layer, the fading skid marks, the cars, the
// particles, then the HUD and the minimap.
import { VIEW, RACE, clamp, lerp } from './config.js';

const GRASS_A = '#5da24a';
const GRASS_B = '#548f42';
const ASPHALT = '#3d4148';
const ASPHALT_EDGE = '#2b2e34';

export class Renderer {
  constructor(canvas, track, rng) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.track = track;
    this.rng = rng;
    // Fixed scene clock / seeded visual randomness for the deterministic
    // screenshot scenes: null in live play (wall clock, Math.random).
    this.sceneTime = null;
    this.sceneRng = null;
    this.trackLayer = this.paintTrackLayer();
    this.skidCanvas = document.createElement('canvas');
    this.skidCanvas.width = 3600;
    this.skidCanvas.height = 2500;
    this.skidCtx = this.skidCanvas.getContext('2d');
    this.skidFadeTimer = 0;
    this.cam = { x: 0, y: 0, zoom: VIEW.zoomBase, shake: 0 };
  }

  // ---- static world -------------------------------------------------------
  paintTrackLayer() {
    const layer = document.createElement('canvas');
    layer.width = 3600;
    layer.height = 2500;
    const g = layer.getContext('2d');
    const t = this.track;
    // Grass, two tones in big soft patches.
    g.fillStyle = GRASS_A;
    g.fillRect(0, 0, 3600, 2500);
    for (let i = 0; i < 90; i++) {
      const x = this.rng() * 3600;
      const y = this.rng() * 2500;
      const r = 60 + this.rng() * 180;
      g.fillStyle = this.rng() > 0.5 ? GRASS_B : '#66ad54';
      g.globalAlpha = 0.5;
      g.beginPath();
      g.ellipse(x, y, r, r * 0.6, this.rng() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    // Dirt runoff outside the corners: brown patches hugging the track.
    for (let i = 0; i < t.count; i += 7) {
      if (t.curve[i] > 0.0011 && this.rng() > 0.45) {
        const p = t.samples[i];
        g.fillStyle = '#a9804f';
        g.globalAlpha = 0.55;
        g.beginPath();
        g.arc(p.x + (this.rng() - 0.5) * 260, p.y + (this.rng() - 0.5) * 260, 26 + this.rng() * 42, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    // Asphalt: one fat stroke along the centreline, then a thinner edge.
    g.lineJoin = 'round';
    g.lineCap = 'round';
    const path = () => {
      g.beginPath();
      t.samples.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
      g.closePath();
    };
    path();
    g.strokeStyle = ASPHALT_EDGE;
    g.lineWidth = t.halfWidth * 2 + 14;
    g.stroke();
    path();
    g.strokeStyle = ASPHALT;
    g.lineWidth = t.halfWidth * 2;
    g.stroke();
    // Centre dashes.
    g.setLineDash([34, 44]);
    path();
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = 5;
    g.stroke();
    g.setLineDash([]);
    // Edge lines.
    path();
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 4;
    g.stroke();
    // Red/white curbs where the road bends hard.
    for (let i = 0; i < t.count; i++) {
      if (t.curve[i] > 0.0009) {
        const p = t.samples[i];
        const a = t.heading[i];
        const nx = -Math.sin(a);
        const ny = Math.cos(a);
        const red = Math.floor(i / 3) % 2 === 0;
        g.fillStyle = red ? '#d23b2e' : '#f2ede2';
        g.save();
        g.translate(p.x + nx * (t.halfWidth + 2), p.y + ny * (t.halfWidth + 2));
        g.rotate(a);
        g.fillRect(-7, -7, 14, 14);
        g.restore();
      }
    }
    // Boost pads: cyan chevrons across the road.
    for (const pad of t.pads) {
      const p = t.pointAt(pad.at);
      const a = p.angle;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(a);
      g.fillStyle = '#19c2e6';
      for (let k = -1; k <= 1; k++) {
        g.beginPath();
        g.moveTo(k * 44 - 16, -58);
        g.lineTo(k * 44 + 16, 0);
        g.lineTo(k * 44 - 16, 58);
        g.lineTo(k * 44 + 2, 0);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    // Start / finish: a checkered band across the road.
    const s0 = t.pointAt(0);
    g.save();
    g.translate(s0.x, s0.y);
    g.rotate(s0.angle);
    const cell = 15.8;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 12; c++) {
        g.fillStyle = (r + c) % 2 === 0 ? '#111111' : '#f5f2e8';
        g.fillRect(-cell + r * cell, -94.8 + c * cell, cell, cell);
      }
    }
    g.restore();
    // Trees and tyre stacks, kept off the asphalt.
    for (let i = 0; i < 110; i++) {
      const x = 60 + this.rng() * 3480;
      const y = 60 + this.rng() * 2380;
      const near = t.nearest(x, y, null);
      if (near.dist < t.halfWidth + 90) continue;
      if (this.rng() > 0.72) {
        // Tyre stack: three dark rings.
        g.fillStyle = '#22252a';
        for (let k = 0; k < 3; k++) {
          g.beginPath();
          g.arc(x + (k - 1) * 14, y, 13, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = '#3a3e46';
        for (let k = 0; k < 3; k++) {
          g.beginPath();
          g.arc(x + (k - 1) * 14, y, 6, 0, Math.PI * 2);
          g.fill();
        }
      } else {
        g.fillStyle = '#2f7a33';
        g.beginPath();
        g.arc(x, y, 20 + this.rng() * 10, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#3f9a44';
        g.beginPath();
        g.arc(x - 5, y - 6, 12 + this.rng() * 6, 0, Math.PI * 2);
        g.fill();
      }
    }
    return layer;
  }

  // ---- skid marks ----------------------------------------------------------
  addSkid(car) {
    const g = this.skidCtx;
    const fx = Math.cos(car.angle);
    const fy = Math.sin(car.angle);
    const rx = -fy;
    const ry = fx;
    g.fillStyle = 'rgba(20,20,22,0.55)';
    for (const side of [-13, 13]) {
      g.beginPath();
      g.arc(car.x + rx * side - fx * 16, car.y + ry * side - fy * 16, 4.5, 0, Math.PI * 2);
      g.fill();
    }
  }

  fadeSkids(dt) {
    this.skidFadeTimer += dt;
    if (this.skidFadeTimer > 2.5) {
      this.skidFadeTimer = 0;
      const g = this.skidCtx;
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = 'rgba(0,0,0,0.05)';
      g.fillRect(0, 0, 3600, 2500);
      g.globalCompositeOperation = 'source-over';
    }
  }

  // ---- frame ----------------------------------------------------------------
  draw(state) {
    const { ctx } = this;
    const { player, cars, particles, race } = state;
    const W = VIEW.width;
    const H = VIEW.height;
    // Camera: follow the player with a velocity lookahead, zoom out a touch
    // at speed, shake on impacts.
    const speedRatio = clamp(Math.hypot(player.vx, player.vy) / 700, 0, 1);
    const zoom = VIEW.zoomBase - speedRatio * VIEW.zoomSpeed;
    const lookX = player.vx * 0.32;
    const lookY = player.vy * 0.32;
    const tx = player.x + lookX;
    const ty = player.y + lookY;
    // Snap when far away (teleports, screenshot setups); glide when close.
    if (!this.cam.x || Math.hypot(tx - this.cam.x, ty - this.cam.y) > 500) {
      this.cam.x = tx;
      this.cam.y = ty;
    } else {
      this.cam.x = lerp(this.cam.x, tx, 0.12);
      this.cam.y = lerp(this.cam.y, ty, 0.12);
    }
    this.cam.zoom = lerp(this.cam.zoom || zoom, zoom, 0.08);
    // Keep the view inside the world: no void beyond the grass.
    const halfW = W / 2 / this.cam.zoom;
    const halfH = H / 2 / this.cam.zoom;
    this.cam.x = clamp(this.cam.x, halfW, 3600 - halfW);
    this.cam.y = clamp(this.cam.y, halfH, 2500 - halfH);
    this.cam.shake = Math.max(0, this.cam.shake - 0.05);
    const rnd = this.sceneRng ? this.sceneRng() : Math.random();
    const rnd2 = this.sceneRng ? this.sceneRng() : Math.random();
    const shX = (rnd - 0.5) * this.cam.shake * 14;
    const shY = (rnd2 - 0.5) * this.cam.shake * 14;

    ctx.fillStyle = '#1d2b1a';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 + shX, H / 2 + shY);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);
    ctx.drawImage(this.trackLayer, 0, 0);
    ctx.drawImage(this.skidCanvas, 0, 0);
    this.drawNitroSpots(state);
    this.drawParticles(particles);
    // Cars, slowest first so the leaders draw on top.
    const ordered = [...cars].sort((a, b) => a.u - b.u);
    for (const car of ordered) this.drawCar(car);
    ctx.restore();

    this.drawHUD(state);
    this.drawMinimap(state);
    if (state.countdown > 0) this.drawCountdown(state.countdown);
    if (race.message) this.drawMessage(race.message);
  }

  drawNitroSpots(state) {
    const { ctx } = this;
    const { race } = state;
    for (let i = 0; i < race.nitroActive.length; i++) {
      if (!race.nitroActive[i]) continue;
      const spot = this.track.nitroSpots[i];
      const p = this.track.pointAt(spot.s);
      const nx = -Math.sin(p.angle);
      const ny = Math.cos(p.angle);
      const x = p.x + nx * spot.side * this.track.halfWidth;
      const y = p.y + ny * spot.side * this.track.halfWidth;
      const now = this.sceneTime ?? performance.now();
      const pulse = 1 + Math.sin(now / 240 + i * 2) * 0.12;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = '#ffcf3d';
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8a5a00';
      ctx.font = 'bold 20px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', 0, 1);
      ctx.restore();
    }
  }

  drawParticles(particles) {
    const { ctx } = this;
    for (const p of particles) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1) * p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1 + (1 - p.life / p.maxLife) * 1.6), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawCar(car) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(car.x, car.y);
    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(3, 5, 26, 15, car.angle, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(car.angle);
    // Boost flame.
    if (car.boostTimer > 0 || car.nitroTimer > 0) {
      const fl = 18 + (this.sceneRng ? this.sceneRng() : Math.random()) * 16;
      ctx.fillStyle = '#ff9d00';
      ctx.beginPath();
      ctx.moveTo(-24, -8);
      ctx.lineTo(-24 - fl, 0);
      ctx.lineTo(-24, 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffe14d';
      ctx.beginPath();
      ctx.moveTo(-24, -4);
      ctx.lineTo(-24 - fl * 0.55, 0);
      ctx.lineTo(-24, 4);
      ctx.closePath();
      ctx.fill();
    }
    // Body by silhouette.
    ctx.fillStyle = car.color;
    ctx.strokeStyle = car.dark;
    ctx.lineWidth = 2;
    const body = (w, l, nose) => {
      ctx.beginPath();
      ctx.moveTo(l / 2 + nose, 0);
      ctx.lineTo(l / 2 - 6, -w / 2);
      ctx.lineTo(-l / 2 + 4, -w / 2);
      ctx.lineTo(-l / 2, 0);
      ctx.lineTo(-l / 2 + 4, w / 2);
      ctx.lineTo(l / 2 - 6, w / 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };
    if (car.shape === 'formula') {
      body(24, 52, 12); // long nose
      ctx.fillStyle = car.dark; // rear wing
      ctx.fillRect(-28, -15, 6, 30);
      ctx.fillStyle = '#222'; // wheels
      for (const [wx, wy] of [[16, -14], [16, 14], [-16, -14], [-16, 14]]) ctx.fillRect(wx - 5, wy - 4, 10, 8);
      ctx.fillStyle = '#f5f2e8'; // helmet
      ctx.beginPath();
      ctx.arc(2, 0, 6, 0, Math.PI * 2);
      ctx.fill();
    } else if (car.shape === 'truck') {
      body(30, 56, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(-24, -11, 18, 22); // bed
      ctx.fillStyle = '#cfe8ff'; // windshield
      ctx.fillRect(8, -11, 10, 22);
    } else if (car.shape === 'hatch') {
      body(26, 44, 8);
      ctx.fillStyle = '#cfe8ff';
      ctx.fillRect(2, -10, 12, 20);
      ctx.fillStyle = car.dark;
      ctx.fillRect(-22, -13, 5, 26);
    } else if (car.shape === 'coupe') {
      body(25, 50, 10);
      ctx.fillStyle = '#cfe8ff';
      ctx.beginPath();
      ctx.moveTo(14, -9);
      ctx.lineTo(-2, -9);
      ctx.lineTo(-6, 9);
      ctx.lineTo(14, 9);
      ctx.closePath();
      ctx.fill();
    } else { // sedan
      body(26, 50, 6);
      ctx.fillStyle = '#cfe8ff';
      ctx.fillRect(6, -10, 12, 20);
      ctx.fillRect(-16, -10, 8, 20);
    }
    // White centre stripe so the player reads instantly.
    if (car.isPlayer) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(-20, -2.5, 40, 5);
    }
    // Headlights.
    ctx.fillStyle = '#fff8c9';
    ctx.beginPath();
    ctx.arc(26, -8, 2.5, 0, Math.PI * 2);
    ctx.arc(26, 8, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---- HUD ------------------------------------------------------------------
  drawHUD(state) {
    const { ctx } = this;
    const { race, player } = state;
    const W = VIEW.width;
    ctx.textBaseline = 'alphabetic';
    // Top-left: lap + position.
    ctx.fillStyle = 'rgba(12,16,12,0.55)';
    ctx.beginPath();
    ctx.roundRect(16, 14, 250, 92, 12);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px Arial';
    ctx.textAlign = 'left';
    ctx.fillText(`LAP ${Math.min(player.lap, RACE.laps)}/${RACE.laps}`, 32, 52);
    const pos = race.positionOf(player);
    ctx.font = 'bold 30px Arial';
    ctx.fillStyle = pos === 1 ? '#ffcf3d' : '#ffffff';
    ctx.fillText(`${pos}${['st', 'nd', 'rd'][pos - 1] || 'th'} / 5`, 32, 90);
    // Top-right: speed + nitro.
    ctx.fillStyle = 'rgba(12,16,12,0.55)';
    ctx.beginPath();
    ctx.roundRect(W - 246, 14, 230, 92, 12);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Arial';
    ctx.textAlign = 'right';
    ctx.fillText(`${player.speedKmh}`, W - 66, 58);
    ctx.font = 'bold 15px Arial';
    ctx.fillStyle = '#c9d4c9';
    ctx.fillText('km/h', W - 32, 58);
    ctx.textAlign = 'left';
    ctx.font = 'bold 14px Arial';
    ctx.fillStyle = '#ffcf3d';
    ctx.fillText('NITRO ' + '◆'.repeat(player.nitro) + '◇'.repeat(Math.max(0, 2 - player.nitro)), W - 230, 92);
    // Top-centre: race time + lap times.
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(12,16,12,0.55)';
    ctx.beginPath();
    ctx.roundRect(W / 2 - 150, 14, 300, 62, 12);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px Arial';
    // Once the player has finished, the clock stops at their finish time
    // instead of running on through the rivals' grace period.
    const shownTime = player.finished && player.finishTime != null ? player.finishTime : race.raceTime;
    ctx.fillText(race.formatTime(shownTime), W / 2, 42);
    ctx.font = '13px Arial';
    ctx.fillStyle = '#c9d4c9';
    const last = race.lapTimes.length ? `LAST ${race.formatTime(race.lapTimes[race.lapTimes.length - 1])}` : 'LAST --:--.---';
    const best = race.bestLap ? `BEST ${race.formatTime(race.bestLap)}` : 'BEST --:--.---';
    ctx.fillText(`${last}   ${best}`, W / 2, 64);
    // Wrong way warning.
    if (player.wrongWayTimer > 1.2) {
      ctx.font = 'bold 34px Arial';
      ctx.fillStyle = '#ff5a4d';
      ctx.fillText('⚠ WRONG WAY', W / 2, 150);
    }
  }

  drawMinimap(state) {
    const { ctx } = this;
    const { race } = state;
    const mw = 210;
    const mh = 146;
    const x0 = VIEW.width - mw - 16;
    const y0 = VIEW.height - mh - 16;
    ctx.fillStyle = 'rgba(12,16,12,0.55)';
    ctx.beginPath();
    ctx.roundRect(x0 - 8, y0 - 8, mw + 16, mh + 16, 12);
    ctx.fill();
    const sx = mw / 3600;
    const sy = mh / 2500;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    this.track.samples.forEach((p, i) => {
      const px = p.x * sx;
      const py = p.y * sy;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();
    for (const car of race.cars) {
      ctx.fillStyle = car.isPlayer ? '#ffffff' : car.color;
      ctx.beginPath();
      ctx.arc(car.x * sx, car.y * sy, car.isPlayer ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#e63b2e';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawCountdown(countdown) {
    const { ctx } = this;
    const W = VIEW.width;
    const lit = 3 - Math.floor(countdown);
    ctx.save();
    ctx.translate(W / 2, 250);
    for (let i = 0; i < 3; i++) {
      const on = i < lit;
      ctx.fillStyle = on ? '#ff2e1f' : '#3a1512';
      ctx.beginPath();
      ctx.arc((i - 1) * 74, 0, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 4;
      ctx.stroke();
      if (on) {
        ctx.fillStyle = 'rgba(255,46,31,0.35)';
        ctx.beginPath();
        ctx.arc((i - 1) * 74, 0, 38, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawMessage(msg) {
    const { ctx } = this;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = 'bold 44px Arial';
    ctx.fillStyle = 'rgba(12,16,12,0.6)';
    const w = ctx.measureText(msg).width + 48;
    ctx.beginPath();
    ctx.roundRect(VIEW.width / 2 - w / 2, 300, w, 66, 12);
    ctx.fill();
    ctx.fillStyle = '#ffcf3d';
    ctx.fillText(msg, VIEW.width / 2, 346);
    ctx.restore();
  }
}
