// Dustline GP — the AI drivers. Each one chases a point ahead on the racing
// line, brakes for the corner it can see coming, dodges the car in front,
// and runs a touch faster when it is behind so the field stays close.
import { RACE, angleDiff, clamp } from './config.js';

// One AI decision. Returns the same input shape the player uses.
export function driveAI(car, race, dt) {
  const track = race.track;
  const speed = Math.hypot(car.vx, car.vy);
  const fwdSpeed = car.vx * Math.cos(car.angle) + car.vy * Math.sin(car.angle);

  // Re-pick a racing-line offset every couple of seconds: rivals do not all
  // take the same line through a corner.
  car.ai.think -= dt;
  if (car.ai.think <= 0) {
    car.ai.think = 1.5 + race.rng() * 1.5;
    car.lineOffset = (race.rng() * 2 - 1) * 46;
  }

  // Aim point: ahead on the line, further ahead the faster we go.
  const look = RACE.aiLookaheadBase + speed * RACE.aiLookaheadSpeed;
  const aim = track.pointAt(car.s + look);
  // Dodge: if a car is close ahead, shift the aim point sideways; if it is
  // right on the bumper, lift off instead of ramming through it.
  let dodge = 0;
  let blocked = false;
  for (const other of race.cars) {
    if (other === car || other.finished) continue;
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    const ahead = dx * Math.cos(car.angle) + dy * Math.sin(car.angle);
    const side = dx * -Math.sin(car.angle) + dy * Math.cos(car.angle);
    if (ahead > 0 && ahead < 110 && Math.abs(side) < 52) {
      dodge = side > 0 ? -58 : 58;
      if (ahead < 55) blocked = true;
      break;
    }
  }
  const nx = -Math.sin(aim.angle);
  const ny = Math.cos(aim.angle);
  const tx = aim.x + nx * (car.lineOffset + dodge);
  const ty = aim.y + ny * (car.lineOffset + dodge);
  const wantAngle = Math.atan2(ty - car.y, tx - car.x);
  const diff = angleDiff(car.angle, wantAngle);
  const steer = clamp(diff * 2.4, -1, 1);
  car.ai.steerSmooth += (steer - car.ai.steerSmooth) * Math.min(1, dt * 10);

  // Corner speed: how much heading change the next stretch demands.
  const corner = track.cornerAhead(car.s, 260);
  const cornerSpeed = 640 - Math.min(corner * 620, 380);
  let throttle = 1;
  let brake = 0;
  if (blocked) throttle = 0.35;
  if (fwdSpeed > cornerSpeed && corner > 0.25) {
    throttle = 0;
    brake = clamp((fwdSpeed - cornerSpeed) / 220, 0.25, 1);
  }
  // Hairpins deserve the handbrake now and then: rotate, don't crawl.
  const handbrake = corner > 0.85 && fwdSpeed > 300 && Math.abs(diff) > 0.55;

  // Rubber-banding against the player keeps the race a race.
  const player = race.player;
  if (player && !car.isPlayer) {
    const gap = player.u - car.u; // positive: the rival is behind
    car.topScale = clamp(1 + (gap / RACE.rubberBandRange) * RACE.rubberBand, 1 - RACE.rubberBand, 1 + RACE.rubberBand);
  }

  // Nitro on a straight, when there is one to spend.
  let boost = false;
  if (car.nitro > 0 && corner < 0.12 && fwdSpeed > 320) {
    boost = true;
    car.nitro -= 1;
    car.nitroTimer = 1.3;
  }
  return { throttle, brake, steer: car.ai.steerSmooth, handbrake, boost };
}
