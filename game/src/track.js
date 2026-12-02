// Dustline GP — the track. A closed Catmull-Rom spline through the control
// points, sampled into a polyline with arc-length tables, so every other
// system can ask: where is the road here, how far along am I, how sharp is
// the corner ahead?
import { TRACK, clamp } from './config.js';

// One Catmull-Rom segment: p0..p3 are consecutive control points, t in [0,1).
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    y: 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  };
}

export class Track {
  constructor() {
    this.halfWidth = TRACK.halfWidth;
    const pts = TRACK.controlPoints;
    const n = pts.length;
    const per = TRACK.samplesPerSegment;
    this.samples = [];
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      for (let k = 0; k < per; k++) {
        this.samples.push(catmullRom(p0, p1, p2, p3, k / per));
      }
    }
    this.count = this.samples.length;
    // Arc-length table: cum[i] is the distance along the loop to sample i.
    this.cum = new Float64Array(this.count + 1);
    for (let i = 0; i < this.count; i++) {
      const a = this.samples[i];
      const b = this.samples[(i + 1) % this.count];
      this.cum[i + 1] = this.cum[i] + Math.hypot(b.x - a.x, b.y - a.y);
    }
    this.length = this.cum[this.count];
    this.gateSpacing = this.length / TRACK.gates;
    // Heading of every sample, for the racing line and the minimap.
    this.heading = new Float64Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const a = this.samples[i];
      const b = this.samples[(i + 1) % this.count];
      this.heading[i] = Math.atan2(b.y - a.y, b.x - a.x);
    }
    // Curvature at every sample: |heading change| per pixel, smoothed.
    this.curve = new Float64Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const h0 = this.heading[(i - 2 + this.count) % this.count];
      const h1 = this.heading[(i + 2) % this.count];
      let d = h1 - h0;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.curve[i] = Math.abs(d) / (this.cum[Math.min(i + 3, this.count)] - this.cum[Math.max(i - 2, 0)] + 1);
    }
    // Boost pads and nitro spots as arc-length intervals. The pad trigger
    // matches the painted chevrons: +-60 px along the road, +-58 px across.
    this.pads = TRACK.boostPads.map((p) => ({
      s0: p.at * this.length - 60,
      s1: p.at * this.length + 60,
      halfLat: 58,
      at: p.at * this.length,
    }));
    this.nitroSpots = TRACK.nitroSpots.map((p) => ({
      s: p.at * this.length,
      side: p.side,
    }));
  }

  // Arc-length s -> sample index (wraps).
  indexAt(s) {
    const wrapped = ((s % this.length) + this.length) % this.length;
    let lo = 0;
    let hi = this.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] < wrapped) lo = mid + 1;
      else hi = mid;
    }
    return clamp(lo - 1, 0, this.count - 1);
  }

  // Point + heading at arc-length s (wraps around the loop).
  pointAt(s) {
    const i = this.indexAt(s);
    const j = (i + 1) % this.count;
    const a = this.samples[i];
    const b = this.samples[j];
    const segLen = this.cum[i + 1] - this.cum[i] || 1;
    const wrapped = ((s % this.length) + this.length) % this.length;
    const t = clamp((wrapped - this.cum[i]) / segLen, 0, 1);
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: this.heading[i],
      index: i,
    };
  }

  // Sharpness of the road ahead of s, over the next `ahead` px: the biggest
  // heading change the driver must make. Peak cumulative change, so an
  // S-bend's opposing turns cannot cancel each other out.
  cornerAhead(s, ahead) {
    return this.bendAhead(s, ahead).turn;
  }

  // Peak heading change ahead of s, plus the distance to where the road
  // first bends hard (heading change over 0.3 rad), or Infinity.
  bendAhead(s, ahead) {
    const i0 = this.indexAt(s);
    const h0 = this.heading[i0];
    let peak = 0;
    let dist = Infinity;
    let d = 0;
    let i = i0;
    while (d < ahead) {
      const j = (i + 1) % this.count;
      d += this.cum[i + 1] - this.cum[i];
      let c = this.heading[j] - h0;
      while (c > Math.PI) c -= Math.PI * 2;
      while (c < -Math.PI) c += Math.PI * 2;
      if (Math.abs(c) > peak) peak = Math.abs(c);
      if (dist === Infinity && Math.abs(c) > 0.3) dist = d;
      i = j;
    }
    return { turn: peak, dist };
  }

  // Arc-length of checkpoint gate k (0 = the start/finish line).
  gateS(k) {
    return k * this.gateSpacing;
  }

  // Closest point on the road to (x, y), searching the segments in a window
  // around `hint` so a car's projection never jumps across the infield when
  // it cuts a corner. Segments, not vertices: a point whose closest spot
  // lies on the incoming segment no longer snaps to the vertex and jumps.
  nearest(x, y, hint) {
    const span = 56;
    let best = -1;
    let bestD = Infinity;
    let bestT = 0;
    let bestPx = 0;
    let bestPy = 0;
    const start = hint == null ? 0 : hint - span;
    const total = hint == null ? this.count : span * 2 + 1;
    for (let k = 0; k < total; k++) {
      const i = ((start + k) % this.count + this.count) % this.count;
      const p = this.samples[i];
      const q = this.samples[(i + 1) % this.count];
      const vx = q.x - p.x;
      const vy = q.y - p.y;
      const len2 = vx * vx + vy * vy || 1;
      const t = clamp(((x - p.x) * vx + (y - p.y) * vy) / len2, 0, 1);
      const px = p.x + vx * t;
      const py = p.y + vy * t;
      const dx = x - px;
      const dy = y - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; bestT = t; bestPx = px; bestPy = py; }
    }
    const segLen = this.cum[best + 1] - this.cum[best];
    return {
      index: best,
      s: this.cum[best] + segLen * bestT,
      dist: Math.sqrt(bestD),
      // Signed lateral offset: positive = left of the direction of travel.
      lateral: (x - bestPx) * -Math.sin(this.heading[best]) + (y - bestPy) * Math.cos(this.heading[best]),
      nx: bestPx,
      ny: bestPy,
    };
  }

  // Start-line pose for grid slot `slot` (0 = pole): two columns, staggered.
  gridPose(slot) {
    const col = slot % 2;
    const row = Math.floor(slot / 2);
    const s = -34 - row * 62;
    const p = this.pointAt(s);
    const side = col === 0 ? -42 : 42;
    const nx = -Math.sin(p.angle);
    const ny = Math.cos(p.angle);
    return { x: p.x + nx * side, y: p.y + ny * side, angle: p.angle, s };
  }
}
