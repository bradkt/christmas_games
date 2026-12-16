// Reads keyboard, mouse and touch, and turns them into move, aim and throw values.
// Phone: a touch on the left half becomes a joystick; a tap on the right half throws toward that spot.
// Computer: WASD or arrow keys move, the mouse aims, a click throws.

export interface Point { x: number; y: number; }

const JOYSTICK_RANGE = 50; // screen pixels of drag for full speed

export class Input {
  moveX = 0;
  moveY = 0;
  aimX = 1;
  aimY = 0;
  throwSeq = 0; // goes up by one for every throw

  // Joystick position in screen pixels, for drawing. Null when not touched.
  joyStart: Point | null = null;
  joyNow: Point | null = null;

  private keys = new Set<string>();
  private joyTouchId: number | null = null;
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
    if (this.joyTouchId === null) {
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

  private onTouchStart(e: TouchEvent): void {
    e.preventDefault();
    this.mouse = null; // touch devices don't use mouse aim
    for (const t of Array.from(e.changedTouches)) {
      const leftSide = t.clientX < window.innerWidth / 2;
      if (leftSide && this.joyTouchId === null) {
        this.joyTouchId = t.identifier;
        this.joyStart = { x: t.clientX, y: t.clientY };
        this.joyNow = { x: t.clientX, y: t.clientY };
      } else if (!leftSide) {
        this.aimAt(t.clientX, t.clientY);
        this.throwSeq++;
      }
    }
  }

  private onTouchMove(e: TouchEvent): void {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier !== this.joyTouchId || !this.joyStart) continue;
      let dx = t.clientX - this.joyStart.x;
      let dy = t.clientY - this.joyStart.y;
      const len = Math.hypot(dx, dy);
      if (len > JOYSTICK_RANGE) {
        dx = (dx / len) * JOYSTICK_RANGE;
        dy = (dy / len) * JOYSTICK_RANGE;
      }
      this.joyNow = { x: this.joyStart.x + dx, y: this.joyStart.y + dy };
      this.moveX = dx / JOYSTICK_RANGE;
      this.moveY = dy / JOYSTICK_RANGE;
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier !== this.joyTouchId) continue;
      this.joyTouchId = null;
      this.joyStart = null;
      this.joyNow = null;
      this.moveX = 0;
      this.moveY = 0;
    }
  }
}
