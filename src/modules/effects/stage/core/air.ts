// The air on the glass: what the wand stirs, and what a spell's impact pushes through it.
//
// Three things, all of them motion that answers an action (Section 10.6):
//  - the wake of the wand: the tip's own velocity, felt by whatever floats near it (particles swirl
//    round a passing wand, a candle flame leans, a feather stirs);
//  - gusts: a short push outward from where a spell lands or bursts;
//  - rings: the visible shock of that moment, a thin ring of light that runs outward and fades.
//
// Positions here are isotropic like the particles' (x × caster aspect, y), in mirror heights, and
// speeds are mirror heights per second.
//
// A ring is a thin line: at its brightest it covers a percent or two of the glass, each point of the
// glass sees it pass once, rings near each other in place and time are merged, and no more than
// RINGS_PER_SECOND start in any second (ring()), so casting fast cannot stack them into a flash. Under reduced motion there are no rings and no gusts;
// the wake stays, since it only moves what the player moves.

import type { XY } from './anchors';
import type { View } from './view';

const TAU = Math.PI * 2;

/** How far the wand's wake reaches, mirror heights. */
export const WAKE_RADIUS = 0.11;
/** The tip's speed is smoothed over about this long, and dies away this fast when samples stop. */
const WAKE_SMOOTH_MS = 70;
const WAKE_DECAY_MS = 110;
/** Faster than this is a tracker's jump, not a hand. */
const WAKE_MAX_SPEED = 4;

const MAX_RINGS = 6;
const MAX_GUSTS = 6;
/** A ring asked for this close (mirror heights, ms) to one already running is not drawn again. */
const RING_NEAR = 0.07;
const RING_NEAR_MS = 260;
/** At most this many rings start in any second, whatever asks for them (a pack's steps included):
 *  the same count as the flash budget, so a point of the glass is never crossed more often. */
export const RINGS_PER_SECOND = 3;

export interface RingOptions {
  /** Caster space. */
  x: number;
  y: number;
  color: string;
  /** Radius at the start and at the end, mirror heights (a smaller end closes inward). */
  from: number;
  to: number;
  ms: number;
  /** Peak alpha of its bright line, at most 0.5. */
  alpha?: number;
  /** Line width, mirror heights. */
  width?: number;
}

interface Ring extends Required<RingOptions> {
  born: number;
}

interface Gust {
  /** Isotropic. */
  x: number;
  y: number;
  born: number;
  /** Peak push, mirror heights per second. */
  strength: number;
  /** How far its front runs, mirror heights, and for how long. */
  reach: number;
  ms: number;
}

const easeOut = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

export class Air {
  /** The tip, isotropic, and its smoothed velocity. */
  tipX = 0;
  tipY = 0;
  vx = 0;
  vy = 0;
  private seen = false;
  private sampleAt = -Infinity;
  private arrivedAt = -Infinity;
  private gusts: Gust[] = [];
  private rings: Ring[] = [];
  /** When the last few rings started. */
  private ringStarts: number[] = [];
  private aspect = 16 / 9;

  /** The tip's speed, mirror heights per second. */
  get speed(): number {
    return Math.hypot(this.vx, this.vy);
  }

  /** A filtered tip sample (caster space; `t` its capture time, `now` its arrival). */
  sample(x: number, y: number, t: number, now: number, aspect: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.aspect = aspect > 0 ? aspect : this.aspect;
    const ix = x * this.aspect;
    const dt = t - this.sampleAt;
    if (this.seen && dt > 4 && dt < 250) {
      let vx = ((ix - this.tipX) / dt) * 1000, vy = ((y - this.tipY) / dt) * 1000;
      const sp = Math.hypot(vx, vy);
      if (sp > WAKE_MAX_SPEED) {
        vx *= WAKE_MAX_SPEED / sp;
        vy *= WAKE_MAX_SPEED / sp;
      }
      const k = 1 - Math.exp(-dt / WAKE_SMOOTH_MS);
      this.vx += (vx - this.vx) * k;
      this.vy += (vy - this.vy) * k;
    } else if (!this.seen || dt >= 250) {
      this.vx = 0;
      this.vy = 0;
    }
    if (dt > 4 || !this.seen) {
      this.tipX = ix;
      this.tipY = y;
      this.sampleAt = t;
    }
    this.seen = true;
    this.arrivedAt = now;
  }

  /** The tip left the view: its wake dies away. */
  lost(): void {
    this.seen = false;
  }

  /** A push outward from (x, y) in caster space. */
  gust(x: number, y: number, strength: number, now: number, reach = 0.3, ms = 420): void {
    if (!(strength > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.gusts.length >= MAX_GUSTS) this.gusts.shift();
    this.gusts.push({ x: x * this.aspect, y, born: now, strength: Math.min(2.5, strength), reach, ms });
  }

  /** A ring of light from (x, y). Returns false when one is already running there. */
  ring(o: RingOptions, now: number): boolean {
    if (!Number.isFinite(o.x) || !Number.isFinite(o.y) || !(o.ms > 0)) return false;
    for (const r of this.rings) {
      if (now - r.born < RING_NEAR_MS && Math.hypot((r.x - o.x) * this.aspect, r.y - o.y) < RING_NEAR) return false;
    }
    if (this.rings.length >= MAX_RINGS) return false;
    while (this.ringStarts.length && this.ringStarts[0] <= now - 1000) this.ringStarts.shift();
    if (this.ringStarts.length >= RINGS_PER_SECOND) return false;
    this.ringStarts.push(now);
    this.rings.push({ ...o, alpha: Math.min(0.5, o.alpha ?? 0.4), width: o.width ?? 0.004, born: now });
    return true;
  }

  /** Something is still running outward (the stage then draws every frame). */
  active(): boolean {
    return this.rings.length > 0 || this.gusts.length > 0;
  }

  /** The wand is stirring the air now. */
  stirring(): boolean {
    return this.seen && this.speed > 0.05;
  }

  update(now: number, rawDt: number, aspect: number): void {
    if (aspect > 0) this.aspect = aspect;
    // No fresh sample: the hand has stopped or left, and the wake dies away.
    if (!this.seen || now - this.arrivedAt > 60) {
      const k = Math.exp(-Math.max(0, rawDt) / WAKE_DECAY_MS);
      this.vx *= k;
      this.vy *= k;
      if (Math.abs(this.vx) < 1e-3) this.vx = 0;
      if (Math.abs(this.vy) < 1e-3) this.vy = 0;
    }
    if (this.rings.some((r) => now - r.born >= r.ms)) this.rings = this.rings.filter((r) => now - r.born < r.ms);
    if (this.gusts.some((g) => now - g.born >= g.ms)) this.gusts = this.gusts.filter((g) => now - g.born < g.ms);
  }

  clear(): void {
    this.rings = [];
    this.ringStarts = [];
    this.gusts = [];
    this.vx = 0;
    this.vy = 0;
    this.seen = false;
  }

  /**
   * The air's velocity at an isotropic point, written to `out`. Returns false (and leaves `out`
   * alone) where the air is still. Beside the wand the air is dragged along with it and curls back
   * round its sides, so what floats there swirls rather than simply following.
   */
  windAt(ix: number, iy: number, now: number, out: XY): boolean {
    let wx = 0, wy = 0;
    const sp2 = this.vx * this.vx + this.vy * this.vy;
    if (sp2 > 0.0025) {
      const dx = ix - this.tipX, dy = iy - this.tipY;
      const d2 = dx * dx + dy * dy;
      const R2 = WAKE_RADIUS * WAKE_RADIUS;
      if (d2 < R2 * 6) {
        const fall = Math.exp(-d2 / R2);
        // Which side of the wand's path the point is on, and how far out: the curl grows away from
        // the path and turns opposite ways on its two sides.
        const side = (this.vx * dy - this.vy * dx) / (WAKE_RADIUS * Math.sqrt(sp2));
        const curl = 0.55 * Math.max(-1.2, Math.min(1.2, side));
        wx += (this.vx * 0.85 - this.vy * curl) * fall;
        wy += (this.vy * 0.85 + this.vx * curl) * fall;
      }
    }
    for (const g of this.gusts) {
      const k = (now - g.born) / g.ms;
      if (k < 0 || k >= 1) continue;
      const dx = ix - g.x, dy = iy - g.y;
      const d = Math.hypot(dx, dy);
      const front = g.reach * easeOut(k);
      const w = 0.05 + g.reach * 0.25;
      const e = (d - front) / w;
      if (e > 2.5 || e < -2.5 || d < 1e-4) continue;
      const push = (g.strength * Math.exp(-e * e) * (1 - k)) / d;
      wx += dx * push;
      wy += dy * push;
    }
    if (wx * wx + wy * wy < 1e-4) return false;
    out.x = wx;
    out.y = wy;
    return true;
  }

  /** The same for a point in caster space (props). */
  windAtCaster(x: number, y: number, now: number, out: XY): boolean {
    return this.windAt(x * this.aspect, y, now, out);
  }

  /** Light layer: the rings, each a soft band with a fine bright line on its leading edge. */
  draw(ctx: CanvasRenderingContext2D, view: View, now: number, reducedMotion: boolean): void {
    if (reducedMotion || !this.rings.length) return;
    const H = view.height * view.dpr;
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.rings) {
      const k = (now - r.born) / r.ms;
      if (k < 0 || k >= 1) continue;
      const radius = (r.from + (r.to - r.from) * easeOut(k)) * H;
      if (radius < 1) continue;
      const fade = (1 - k) ** 1.6 * Math.min(1, k / 0.08);
      const cx = view.px(r.x), cy = view.py(r.y);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = r.alpha * 0.22 * fade;
      ctx.lineWidth = Math.max(2, r.width * H * 4.5);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1, radius - r.width * H * 2), 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = r.alpha * fade;
      ctx.lineWidth = Math.max(1, r.width * H);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}
