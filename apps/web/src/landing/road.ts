import { clamp, layRoad, type Disc, type RoadLayout } from './roadLayout.js';

/** Which disc to describe, and how the road is being looked at. */
export interface Reading {
  disc: number;
  why: 'live' | 'pointed' | 'travelling';
}

interface Parts {
  canvas: HTMLCanvasElement;
  /** The box next to the disc that is being described. */
  label: HTMLElement;
  /** Sits where the road meets the horizon. */
  end: HTMLElement;
  /** The road starts below this. */
  above: HTMLElement;
  /** Puts words into the label. */
  describe: (reading: Reading) => void;
}

const GLOW = '255, 176, 122';
const PALE = '246, 226, 214';
/** Milliseconds. */
const BUILD = 2_400;
const HOLD = 2_900;
const HANDOVER = 1_150;
const JOURNEY = 8_200;
const ARRIVED = 2_600;
const FADE = 900;
/** Discs that are fading in at the same time while the road is built. */
const APPEARING = 14;
/** Handovers shown before the road starts over. */
const HANDOVERS = 13;

const smooth = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * Draws the renewals of an address as a road of discs and hands a light from one to the
 * next, the way the permission to deliver is handed on. `travel` runs it to the end.
 */
export class Road {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private layout: RoadLayout = { width: 0, height: 0, horizon: 0, flat: 1, discs: [] };
  /** What the layout was made for. */
  private size = '';
  private mode: 'build' | 'rest' | 'travel' | 'arrived' | 'fade' = 'build';
  private since = 0;
  private last = 0;
  private request = 0;
  /** Glow of each disc, 0 to 1. */
  private readonly heat: Float32Array;
  /** Where the light is. Between two discs during a handover. */
  private light = 0;
  private from = 0;
  private built = 0;
  private strength = 1;
  private pointed = -1;
  private labelAt: { x: number; y: number } | undefined;

  constructor(private readonly parts: Parts, private readonly count: number) {
    this.ctx = parts.canvas.getContext('2d')!;
    this.heat = new Float32Array(count);
    this.resize();
    if (this.still) this.settle();
  }

  resize(): void {
    const { canvas, above, end } = this.parts;
    const box = canvas.getBoundingClientRect();
    const top = above.getBoundingClientRect().bottom - box.top;
    const size = [box.width, box.height, top].join();
    if (size === this.size) return;
    this.size = size;
    const dense = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(box.width * dense);
    canvas.height = Math.round(box.height * dense);
    this.ctx.setTransform(dense, 0, 0, dense, 0, 0);
    this.layout = layRoad(this.count, box.width, box.height, top);
    this.labelAt = undefined;
    end.style.transform = `translate(${Math.round(box.width / 2 + 28)}px, ${this.layout.horizon - 25}px)`;
    if (this.still) this.draw(0);
  }

  start(): void {
    if (this.still || this.request) return;
    this.last = 0;
    this.request = requestAnimationFrame(this.frame);
  }

  stop(): void {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }

  /** Sends the light from where it is to the last renewal. */
  travel(): void {
    this.pointed = this.still ? this.count - 1 : -1;
    if (this.still) return this.draw(0);
    this.from = this.mode === 'rest' ? Math.floor(this.light) : 0;
    this.built = this.count + APPEARING;
    this.strength = 1;
    this.enter('travel');
  }

  /** The disc under the pointer, or -1. */
  find(x: number, y: number): number {
    const { discs, horizon } = this.layout;
    if (y < horizon - 8) return -1;
    let [best, closest] = [-1, 26];
    discs.forEach((disc, n) => {
      const distance = Math.hypot(x - disc.x, (y - disc.y) / 0.7) - disc.radius;
      if (distance < closest) [best, closest] = [n, distance];
    });
    return best;
  }

  /** Describes one disc until told otherwise. -1 stops that. */
  point(disc: number): void {
    if (this.mode === 'build' || this.mode === 'travel') return;
    this.pointed = disc;
    if (this.still) this.draw(0);
  }

  get current(): number {
    return this.pointed >= 0 ? this.pointed : Math.floor(this.light);
  }

  private enter(mode: Road['mode']): void {
    this.mode = mode;
    this.since = 0;
  }

  /** The road as it really is today: whole, with the first renewal in force. */
  private settle(): void {
    this.enter('rest');
    this.built = this.count + APPEARING;
    this.light = 0;
    this.heat.fill(0);
    this.heat[0] = 1;
  }

  private readonly frame = (now: number): void => {
    const passed = this.last ? Math.min(60, now - this.last) : 16;
    this.last = now;
    this.since += passed;
    this.move(passed);
    this.cool(passed);
    this.draw(now);
    this.request = requestAnimationFrame(this.frame);
  };

  private move(passed: number): void {
    const { since, count } = this;
    switch (this.mode) {
      case 'build': // the way a chain is built: the last renewal first
        this.built = (count + APPEARING) * smooth(since / BUILD);
        if (since > BUILD + 250) this.enter('rest');
        break;
      case 'rest': {
        this.strength = Math.min(1, this.strength + passed / 700);
        const held = Math.floor(this.light);
        if (since <= HOLD) break;
        if (this.pointed >= 0) this.since = HOLD;
        else if (held >= HANDOVERS) this.enter('fade');
        else if (since >= HOLD + HANDOVER) {
          this.light = held + 1;
          this.enter('rest');
        } else this.light = held + Math.min(0.999, smooth((since - HOLD) / HANDOVER));
        break;
      }
      case 'travel': {
        const t = clamp(since / JOURNEY, 0, 1);
        this.light = this.from + (count - 1 - this.from) * (0.55 * smooth(t) + 0.45 * t * t);
        if (t === 1) this.enter('arrived');
        break;
      }
      case 'arrived':
        if (since > ARRIVED) this.enter('fade');
        break;
      case 'fade':
        this.strength = 1 - clamp(since / FADE, 0, 1);
        if (this.strength === 0) this.settle();
    }
  }

  /** Lights the disc the light is on, and lets the ones it has left go dark. */
  private cool(passed: number): void {
    if (this.mode === 'build' || this.mode === 'fade') return;
    const on = Math.floor(this.light);
    const between = this.light - on;
    const moving = this.mode !== 'rest';
    for (let n = 0; n < this.count; n++) {
      const trail = moving && n <= on ? 0.4 : 0;
      this.heat[n] = Math.max(trail, this.heat[n]! - passed / (moving ? 1_300 : 620));
    }
    if (moving) for (let n = Math.max(this.from, on - 8); n <= on; n++) this.heat[n] = 1; // a fast light touches every disc
    else {
      this.heat[on] = 1 - smooth((between - 0.35) / 0.65);
      if (on + 1 < this.count) this.heat[on + 1] = smooth((between - 0.3) / 0.7);
    }
  }

  private lightAt(): Pick<Disc, 'x' | 'y' | 'radius'> {
    const { discs } = this.layout;
    const on = Math.floor(this.light);
    const [a, b, t] = [discs[on]!, discs[Math.min(this.count - 1, on + 1)]!, this.light - on];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, radius: a.radius };
  }

  private glow(x: number, y: number, rx: number, ry: number, stops: [number, string][]): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const paint = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [offset, colour] of stops) paint.addColorStop(offset, colour);
    ctx.fillStyle = paint;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  private ring({ x, y }: { x: number; y: number }, rx: number, ry = rx * this.layout.flat): void {
    this.ctx.beginPath();
    this.ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
  }

  private draw(now: number): void {
    const { ctx, count, mode } = this;
    const { width, height, discs, flat } = this.layout;
    ctx.clearRect(0, 0, width, height);
    this.drawHorizon();

    const first = Math.max(0, Math.floor(count - this.built));
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${PALE}, 0.1)`;
    ctx.beginPath();
    for (const { x, y } of discs.slice(first)) ctx.lineTo(x, y);
    ctx.stroke();

    const light = this.lightAt();
    const shining = mode === 'build' ? 0 : this.strength;
    if (shining > 0) {
      const reach = Math.max(light.radius, 9) * 10;
      this.glow(light.x, light.y, reach, reach * flat, [
        [0, `rgba(${GLOW}, ${0.42 * shining})`], [0.3, `rgba(${GLOW}, ${0.15 * shining})`], [1, `rgba(${GLOW}, 0)`],
      ]);
    }
    for (let n = count - 1; n >= first; n--) this.drawDisc(n, light, shining);

    const next = Math.floor(this.light) + 1;
    if (mode === 'rest' && next < count) {
      ctx.strokeStyle = `rgba(${GLOW}, ${(0.55 + 0.2 * Math.sin(now / 520)) * shining})`;
      ctx.lineWidth = 1.25;
      this.ring(discs[next]!, discs[next]!.radius);
      ctx.stroke();
    }
    this.drawLabel(shining);
    this.parts.end.classList.toggle('on', mode === 'rest' || mode === 'fade');
  }

  private drawHorizon(): void {
    const { ctx, mode, light, count } = this;
    const { width, horizon } = this.layout;
    const dawn = mode === 'travel' ? smooth((light / count - 0.55) / 0.45) : mode === 'arrived' ? 1 : 0;
    this.glow(width / 2, horizon, Math.min(width * 0.62, 900), 150 + 40 * dawn, [
      [0, `rgba(${GLOW}, ${0.17 + 0.13 * dawn})`], [0.35, 'rgba(226, 130, 110, 0.075)'], [1, 'rgba(120, 60, 90, 0)'],
    ]);
    const line = ctx.createLinearGradient(0, 0, width, 0);
    line.addColorStop(0, `rgba(${PALE}, 0)`);
    line.addColorStop(0.5, 'rgba(255, 214, 186, 0.42)');
    line.addColorStop(1, `rgba(${PALE}, 0)`);
    ctx.fillStyle = line;
    ctx.fillRect(0, horizon - 0.5, width, 1);
  }

  private drawDisc(n: number, light: { x: number; y: number; radius: number }, shining: number): void {
    const { ctx } = this;
    const { flat, discs } = this.layout;
    const disc = discs[n]!;
    const spent = this.mode === 'rest' && n < Math.floor(this.light);
    const spread = Math.max(light.radius, 12) * 4.6;
    const near = shining * Math.exp(-(((disc.x - light.x) ** 2 + ((disc.y - light.y) / flat) ** 2) / spread ** 2));
    const appeared = clamp((this.built - (this.count - 1 - n)) / APPEARING, 0, 1);
    const far = 1 - smooth((disc.scale - 0.03) / 0.45);

    this.ring(disc, disc.radius, Math.max(0.6, disc.radius * flat));
    if (disc.radius > 2.4) {
      const [r, g, b] = [70 + 44 * near + 40 * far, 50 + 22 * near + 30 * far, 70 + 2 * near + 18 * far].map(Math.round);
      ctx.fillStyle = spent ? 'rgba(12, 7, 14, 0.75)' : `rgba(${r}, ${g}, ${b}, ${0.82 * appeared})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, ${Math.round(226 - 30 * near)}, ${Math.round(206 - 60 * near)}, ${(spent ? 0.2 : 0.4 + 0.14 * far + 0.4 * near) * appeared})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = `rgba(255, 222, 200, ${(0.34 + 0.26 * far) * appeared})`;
      ctx.fill();
    }

    const heat = this.heat[n]!;
    if (heat > 0.004) {
      const size = disc.radius * (0.55 + 0.45 * heat);
      ctx.fillStyle = `rgba(${GLOW}, ${heat * this.strength})`;
      this.ring(disc, Math.max(1.3, size), Math.max(1, size * flat));
      ctx.fill();
    }
    if (n === this.pointed) {
      ctx.strokeStyle = `rgb(${GLOW})`;
      ctx.lineWidth = 1.5;
      this.ring(disc, Math.max(disc.radius + 4, 7), Math.max((disc.radius + 4) * flat, 4));
      ctx.stroke();
    }
  }

  private reading(): Reading | undefined {
    const disc = this.current;
    if (this.pointed >= 0) return { disc, why: 'pointed' };
    if (this.mode === 'travel' || this.mode === 'arrived') return { disc, why: 'travelling' };
    return this.mode === 'rest' ? { disc, why: 'live' } : undefined;
  }

  /** Keeps the label over its disc, or under it if it would touch the text. */
  private drawLabel(shining: number): void {
    const { ctx } = this;
    const { label, describe } = this.parts;
    const { width, horizon, flat, discs } = this.layout;
    const reading = this.reading();
    const visible = !!reading && shining > 0.6;
    if (reading && visible) {
      describe(reading);
      const { x, y, radius } = discs[reading.disc]!;
      const [w, h, gap, half] = [label.offsetWidth, label.offsetHeight, width < 760 ? 11 : 20, radius * flat];
      const over = y - half - gap - h;
      const goal = { x: clamp(x - w / 2, 14, width - w - 14), y: over < horizon + 6 ? y + half + gap : over };
      const jump = !this.labelAt || this.still || !label.classList.contains('on');
      const at = jump ? goal : { x: this.labelAt!.x + (goal.x - this.labelAt!.x) * 0.3, y: this.labelAt!.y + (goal.y - this.labelAt!.y) * 0.2 };
      this.labelAt = at;
      label.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
      const [top, bottom] = at.y > y ? [y + half, at.y] : [at.y + h, y - half];
      if (bottom > top) {
        ctx.fillStyle = 'rgba(255, 214, 186, 0.38)';
        ctx.fillRect(Math.round(x), top, 1, bottom - top);
      }
    }
    label.classList.toggle('on', visible);
  }
}
