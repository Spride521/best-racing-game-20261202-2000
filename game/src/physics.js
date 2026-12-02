// Dustline GP — car physics. Arcade, not simulation: a velocity vector with
// strong forward grip and weak lateral grip, so the car slides when the
// handbrake drops the grip, and the road (or the grass) decides the rest.
import { PHYSICS, clamp } from './config.js';

export function makeCar(def, pose) {
  return {
    name: def.name,
    color: def.color,
    dark: def.dark,
    shape: def.shape,
    skill: def.skill,
    isPlayer: !!def.isPlayer,
    x: pose.x,
    y: pose.y,
    angle: pose.angle,
    vx: 0,
    vy: 0,
    // Race state
    s: pose.s,
    u: pose.s, // unwrapped distance travelled along the track
    prevIndex: 0,
    lap: 1,
    lapStart: 0, // race time when this car started its current lap
    finished: false,
    finishTime: null,
    // Driving state
    offTrack: false,
    drifting: false,
    boostTimer: 0,
    nitro: 0,
    nitroTimer: 0,
    scrapeCooldown: 0,
    speedKmh: 0,
    wrongWayTimer: 0,
    lineOffset: 0,
    ai: { steerSmooth: 0, think: 0 },
  };
}

// One physics step. `input` is {throttle, brake, steer, handbrake, boost}.
// `track` gives the road; `events` collects sounds/particles for this step.
export function stepCar(car, input, dt, track, events) {
  const P = PHYSICS;
  const fwdX = Math.cos(car.angle);
  const fwdY = Math.sin(car.angle);
  // Decompose velocity into forward / lateral parts.
  let fwdSpeed = car.vx * fwdX + car.vy * fwdY;
  let latSpeed = car.vx * -fwdY + car.vy * fwdX;

  // Steering authority grows with speed, then falls off a little at the top
  // so fast corners stay honest: brake early, like the fast drivers do.
  const authority = clamp(Math.abs(fwdSpeed) / 220, 0, 1) * (1 - Math.min(Math.abs(fwdSpeed) / 1600, 0.32));
  car.angle += input.steer * P.steerRate * authority * dt * (fwdSpeed >= -1 ? 1 : -1);

  // Fresh forward vector after steering.
  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  fwdSpeed = car.vx * fx + car.vy * fy;
  latSpeed = car.vx * -fy + car.vy * fx;

  // Road query decides the limits for this step.
  const near = track.nearest(car.x, car.y, car.prevIndex);
  car.prevIndex = near.index;
  car.offTrack = near.dist > TRACK_HALF(track);
  const topSpeed = P.topSpeed * car.skill
    * (car.offTrack ? P.offTrackTop : 1)
    * (car.boostTimer > 0 ? P.boostTop : 1)
    * (car.nitroTimer > 0 ? P.nitroTop : 1)
    * (car.topScale || 1);

  // Engine, brake, reverse.
  if (input.throttle > 0 && fwdSpeed < topSpeed) {
    const boost = car.boostTimer > 0 || car.nitroTimer > 0 ? P.boostAccel : P.accel;
    fwdSpeed += boost * input.throttle * dt * (car.offTrack ? 0.55 : 1);
  }
  if (input.brake > 0) {
    if (fwdSpeed > 8) fwdSpeed -= P.brake * input.brake * dt;
    else fwdSpeed -= P.reverseAccel * input.brake * dt; // reverse
  }
  if (fwdSpeed < -P.reverseTop) fwdSpeed = -P.reverseTop;
  if (fwdSpeed > topSpeed) fwdSpeed = Math.max(topSpeed, fwdSpeed - 500 * dt);

  // Grip: lateral velocity bleeds away fast on asphalt, slowly with the
  // handbrake held — that slide is the drift.
  const grip = input.handbrake ? P.handbrakeGrip : P.grip;
  const wasDrifting = car.drifting;
  car.drifting = input.handbrake && Math.abs(latSpeed) > 90 && Math.abs(fwdSpeed) > 150;
  latSpeed *= Math.exp(-grip * dt);
  if (car.offTrack) {
    fwdSpeed *= Math.exp(-P.offTrackDrag * dt);
    latSpeed *= Math.exp(-P.offTrackDrag * dt);
  }

  // Recompose and integrate.
  car.vx = fx * fwdSpeed + -fy * latSpeed;
  car.vy = fy * fwdSpeed + fx * latSpeed;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speedKmh = Math.round(Math.abs(fwdSpeed) * 0.36);
  if (car.drifting && !wasDrifting) events.push({ type: 'driftStart', car });
  if (car.drifting) events.push({ type: 'drift', car });

  // Timers.
  if (car.boostTimer > 0) car.boostTimer -= dt;
  if (car.nitroTimer > 0) car.nitroTimer -= dt;
  if (car.scrapeCooldown > 0) car.scrapeCooldown -= dt;

  // The wall: the track edge is a soft barrier, not a cliff. Push the car
  // back onto the road, bleed speed, throw sparks.
  const near2 = track.nearest(car.x, car.y, car.prevIndex);
  const limit = TRACK_HALF(track) + 34;
  if (near2.dist > limit) {
    const push = near2.dist - limit;
    const dx = (near2.nx - car.x) / near2.dist;
    const dy = (near2.ny - car.y) / near2.dist;
    car.x += dx * push;
    car.y += dy * push;
    const out = car.vx * -dx + car.vy * -dy; // velocity pointing off-road
    if (out > 0) {
      car.vx += dx * out * (1 + P.wallBounce);
      car.vy += dy * out * (1 + P.wallBounce);
      if (out > 120 && car.scrapeCooldown <= 0) {
        events.push({ type: 'scrape', car, strength: Math.min(out / 500, 1) });
        car.scrapeCooldown = 0.35;
      }
    }
  }

  // Boost pads: on the asphalt, inside the pad's arc-length window.
  for (const pad of track.pads) {
    const s = near2.s;
    const inPad = (s >= pad.s0 && s <= pad.s1) || (s + track.length >= pad.s0 && s + track.length <= pad.s1);
    if (inPad && Math.abs(near2.lateral) < TRACK_HALF(track) * 0.85 && car.boostTimer <= 0) {
      car.boostTimer = P.boostSeconds;
      events.push({ type: 'boost', car });
    }
  }
  return near2;
}

function TRACK_HALF(track) {
  return track.halfWidth;
}

// Progress along the track: unwrapped distance. `near` is the fresh query
// from stepCar. Jumps are refused — a car that cuts the infield earns no
// progress until it rejoins near where it left.
export function advanceProgress(car, near, track, dt) {
  let ds = near.s - car.s;
  const half = track.length / 2;
  if (ds > half) ds -= track.length;
  if (ds < -half) ds += track.length;
  // A car cannot cover more than this in one step; anything bigger is a
  // projection jump, not driving.
  const maxStep = 60;
  if (Math.abs(ds) > maxStep) ds = 0;
  const prevU = car.u;
  car.u += ds;
  car.s = near.s;
  if (car.u < prevU - 1 && Math.abs(car.vx) + Math.abs(car.vy) > 120) {
    car.wrongWayTimer += dt;
  } else {
    car.wrongWayTimer = Math.max(0, car.wrongWayTimer - dt * 2);
  }
}

// Pairwise car collisions: circles that shove each other apart and trade a
// little speed, so door-to-door racing costs both drivers.
export function collideCars(cars, events) {
  const r = PHYSICS.carRadius;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      const min = r * 2;
      if (d2 > 0.01 && d2 < min * min) {
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const overlap = (min - d) / 2;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const impulse = -rel * 0.55;
          a.vx -= nx * impulse;
          a.vy -= ny * impulse;
          b.vx += nx * impulse;
          b.vy += ny * impulse;
          if (rel < -140) events.push({ type: 'bump', a, b, strength: Math.min(-rel / 500, 1) });
        }
      }
    }
  }
}
