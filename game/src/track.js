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
    // Boost pads and nitro spots as arc-length intervals.
    this.pads = TRACK.boostPads.map((p) => ({
      s0: p.at * this.length - 70,
      s1: p.at * this.length + 70,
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
  // heading change the driver must make. AI brakes on this.
  cornerAhead(s, ahead) {
    const i0 = this.indexAt(s);
    const i1 = this.indexAt(s + ahead);
    let d = this.heading[i1] - this.heading[i0];
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  }

  // Closest sample to (x, y), searching a window around `hint` so a car's
  // projection never jumps across the infield when it cuts a corner.
  nearest(x, y, hint) {
    const span = 56;
    let best = -1;
    let bestD = Infinity;
    const start = hint == null ? 0 : hint - span;
    const total = hint == null ? this.count : span * 2 + 1;
    for (let k = 0; k < total; k++) {
      const i = ((start + k) % this.count + this.count) % this.count;
      const p = this.samples[i];
      const dx = p.x - x;
      const dy = p.y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    const p = this.samples[best];
    const q = this.samples[(best + 1) % this.count];
    // Refine along the segment for a smooth arc-length.
    const vx = q.x - p.x;
    const vy = q.y - p.y;
    const len2 = vx * vx + vy * vy || 1;
    const t = clamp(((x - p.x) * vx + (y - p.y) * vy) / len2, 0, 1);
    const px = p.x + vx * t;
    const py = p.y + vy * t;
    return {
      index: best,
      s: this.cum[best] + Math.hypot(px - p.x, py - p.y),
      dist: Math.hypot(x - px, y - py),
      // Signed lateral offset: positive = left of the direction of travel.
      lateral: (x - px) * -Math.sin(this.heading[best]) + (y - py) * Math.cos(this.heading[best]),
      nx: px,
      ny: py,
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
