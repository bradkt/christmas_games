// Reads keyboard, mouse and touch, and turns them into move, aim and throw values.
// Phone: left thumb is a move stick; right thumb is an aim stick that throws when released.
// Computer: WASD or arrow keys move, the mouse aims, a click throws.

export interface Point { x: number; y: number; }

const JOYSTICK_RANGE = 50; // screen pixels of drag for full speed
const AIM_DEADZONE = 12; // smaller drags on the aim stick count as a tap

// One on-screen thumb stick. Positions are in screen pixels.
export interface Stick { touchId: number; start: Point; now: Point; }

export class Input {
  moveX = 0;
  moveY = 0;
  aimX = 1;
  aimY = 0;
  throwSeq = 0; // goes up by one for every throw

  // Active thumb sticks, for drawing. Null when not touched.
  moveStick: Stick | null = null;
  aimStick: Stick | null = null;

  private keys = new Set<string>();
  private mouse: Point | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private toWorld: (sx: number, sy: number) => Point, // screen pixels to arena units
    private myPosition: () => Point | null, // where my elf is in arena units
  ) {
    window.addEventListener('keydown', (e) => this.keys.add(e.key.toLowerCase()));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousemove', (e) => { this.mouse = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.mouse = { x: e.clientX, y: e.clientY };
      this.aimAt(e.clientX, e.clientY);
      this.throwSeq++;
    });

    // passive: false lets us stop the page from scrolling or zooming during play.
    canvas.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: false });
    canvas.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
    canvas.addEventListener('touchend', (e) => this.onTouchEnd(e), { passive: false });
    canvas.addEventListener('touchcancel', (e) => this.onTouchEnd(e), { passive: false });
  }

  // Call once per frame to refresh movement and mouse aim.
  update(): void {
    if (!this.moveStick) {
      const k = this.keys;
      this.moveX = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
      this.moveY = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0);
    }
    if (this.mouse) this.aimAt(this.mouse.x, this.mouse.y);
  }

  // Points the aim from my elf toward a screen position.
  private aimAt(sx: number, sy: number): void {
    const me = this.myPosition();
    if (!me) return;
    const target = this.toWorld(sx, sy);
    const dx = target.x - me.x;
    const dy = target.y - me.y;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      this.aimX = dx / len;
      this.aimY = dy / len;
    }
  }

  // Keeps a stick's knob within reach of where the thumb first landed.
  private moveKnob(stick: Stick, x: number, y: number): { dx: number; dy: number; len: number } {
    let dx = x - stick.start.x;
    let dy = y - stick.start.y;
    const len = Math.hypot(dx, dy);
    if (len > JOYSTICK_RANGE) {
      dx = (dx / len) * JOYSTICK_RANGE;
      dy = (dy / len) * JOYSTICK_RANGE;
    }
    stick.now = { x: stick.start.x + dx, y: stick.start.y + dy };
    return { dx, dy, len };
  }

  private onTouchStart(e: TouchEvent): void {
    e.preventDefault();
    this.mouse = null; // touch devices don't use mouse aim
    for (const t of Array.from(e.changedTouches)) {
      const stick = { touchId: t.identifier, start: { x: t.clientX, y: t.clientY }, now: { x: t.clientX, y: t.clientY } };
      const leftSide = t.clientX < window.innerWidth / 2;
      if (leftSide && !this.moveStick) this.moveStick = stick;
      else if (!leftSide && !this.aimStick) this.aimStick = stick;
    }
  }

  private onTouchMove(e: TouchEvent): void {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (this.moveStick && t.identifier === this.moveStick.touchId) {
        const { dx, dy } = this.moveKnob(this.moveStick, t.clientX, t.clientY);
        this.moveX = dx / JOYSTICK_RANGE;
        this.moveY = dy / JOYSTICK_RANGE;
      } else if (this.aimStick && t.identifier === this.aimStick.touchId) {
        const { dx, dy, len } = this.moveKnob(this.aimStick, t.clientX, t.clientY);
        if (len > AIM_DEADZONE) {
          this.aimX = dx / Math.hypot(dx, dy);
          this.aimY = dy / Math.hypot(dx, dy);
        }
      }
    }
  }

  // Letting go of the aim stick throws. A quick tap throws in the last aimed direction.
  private onTouchEnd(e: TouchEvent): void {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (this.moveStick && t.identifier === this.moveStick.touchId) {
        this.moveStick = null;
        this.moveX = 0;
        this.moveY = 0;
      } else if (this.aimStick && t.identifier === this.aimStick.touchId) {
        this.aimStick = null;
        if (e.type === 'touchend') this.throwSeq++;
      }
    }
  }
}
