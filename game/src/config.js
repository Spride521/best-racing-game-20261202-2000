// Dustline GP — every tuning number and roster entry lives here, in one place.
// The game is a top-down arcade racer: 4 laps, 5 cars, boost pads, nitro, drift.
export const WORLD = { width: 3600, height: 2500 };

export const TRACK = {
  halfWidth: 95,
  samplesPerSegment: 40,
  gates: 8,
  laps: 4,
  // A closed loop with a personality: long bottom straight, a climbing right
  // hairpin, S-curves across the top, and a fast left sweeper back home.
  controlPoints: [
    [420, 1980], [1050, 2100], [1750, 2040], [2400, 2120], [2980, 1980],
    [3300, 1620], [3360, 1080], [3120, 660], [2620, 520], [2140, 700],
    [1820, 1040], [1420, 760], [1020, 480], [560, 560], [360, 980], [330, 1500],
  ],
  // Boost pads: fractions of one lap length, laid on the asphalt.
  boostPads: [{ at: 0.16 }, { at: 0.5 }, { at: 0.8 }],
  // Nitro pickups: fraction of lap + lateral offset (-1..1 across the track).
  nitroSpots: [{ at: 0.34, side: -0.45 }, { at: 0.66, side: 0.45 }],
};

export const PHYSICS = {
  accel: 470, // px/s^2 engine
  brake: 780,
  reverseAccel: 320,
  topSpeed: 640, // px/s, player baseline
  reverseTop: 190,
  steerRate: 2.75, // rad/s at full lock
  grip: 8.5, // lateral velocity damping (1/s); lower = more slide
  handbrakeGrip: 2.1,
  offTrackDrag: 1.9, // extra damping off the asphalt (1/s)
  rollDrag: 0.22, // rolling resistance on any surface (1/s): lifting off slows the car
  offTrackTop: 0.55, // top-speed factor on grass
  boostTop: 1.45, // top-speed factor while boosted
  boostAccel: 900,
  boostSeconds: 0.9, // pad boost duration
  nitroSeconds: 1.3,
  nitroTop: 1.5,
  wallBounce: 0.45, // outward velocity kept after a wall hit
  carRadius: 22,
};

// The field. The player is a long-nose open-wheeler; rivals are told apart by
// silhouette as well as colour, so the race reads at a glance.
export const CARS = [
  { name: 'YOU', color: '#e63b2e', dark: '#8f1d14', shape: 'formula', skill: 1.0, isPlayer: true },
  { name: 'AZURE', color: '#2f7fe0', dark: '#17457f', shape: 'sedan', skill: 0.985 },
  { name: 'STING', color: '#f2c200', dark: '#8a6d00', shape: 'hatch', skill: 0.975 },
  { name: 'IVY', color: '#37b24d', dark: '#1c5c28', shape: 'truck', skill: 0.965 },
  { name: 'VIOLET', color: '#8a4fd0', dark: '#4c2a78', shape: 'coupe', skill: 0.955 },
];

export const RACE = {
  laps: 4,
  countdownSeconds: 3,
  // Rubber-banding keeps the field close for the whole race: a rival behind the
  // player runs a touch faster, one ahead a touch slower.
  rubberBand: 0.09,
  rubberBandRange: 2600, // px of progress over which the band applies
  aiLookaheadBase: 70,
  aiLookaheadSpeed: 0.38,
  finishGraceSeconds: 25, // after the player finishes, rivals get this long
};

// HUD / camera
export const VIEW = {
  width: 1280,
  height: 800,
  zoomBase: 0.92,
  zoomSpeed: 0.16, // zoom out this much at top speed
  shakeDecay: 6,
};

// Deterministic random: mulberry32.
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;

// Shortest signed angle from `from` to `to`, in (-PI, PI].
export function angleDiff(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}
