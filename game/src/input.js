// Dustline GP — keyboard input. Arrows or WASD to drive, Space for nitro,
// P pause, R restart, M mute, Enter to start. Mouse lives on the DOM buttons.
export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set(); // edge-triggered: cleared each frame by consume()
    this.onFirstGesture = null;
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        this.keys.add(e.code);
        this.pressed.add(e.code);
        if (this.onFirstGesture) this.onFirstGesture();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('pointerdown', () => {
      if (this.onFirstGesture) this.onFirstGesture();
    });
  }

  down(code) {
    return this.keys.has(code);
  }

  // True once, the frame the key went down.
  hit(code) {
    return this.pressed.has(code);
  }

  endFrame() {
    this.pressed.clear();
  }

  // The driving input for this frame: Space spends nitro, Shift is the
  // handbrake (hold it through a corner to drift).
  drive() {
    const up = this.down('ArrowUp') || this.down('KeyW');
    const dn = this.down('ArrowDown') || this.down('KeyS');
    const lf = this.down('ArrowLeft') || this.down('KeyA');
    const rt = this.down('ArrowRight') || this.down('KeyD');
    return {
      throttle: up ? 1 : 0,
      brake: dn ? 1 : 0,
      steer: (lf ? -1 : 0) + (rt ? 1 : 0),
      handbrake: this.down('ShiftLeft') || this.down('ShiftRight'),
      boost: this.down('Space'),
    };
  }
}
