import { describe, expect, it } from 'vitest';
import { Air, RINGS_PER_SECOND, WAKE_RADIUS } from './air';
import { ParticleSystem } from './particles';
import { createRandom } from './random';
import { Bolt, BOLT_TRAVEL_MS, wardTouch } from './shapes';
import type { BoltParams } from './limits';

const ASPECT = 16 / 9;

/** An air whose wand has moved steadily to the right at `speed` mirror heights per second, and is
 *  now at caster (0.5, 0.5). */
function sweeping(speed: number): Air {
  const air = new Air();
  for (let i = 0; i <= 20; i++) {
    const t = i * 16;
    const x = 0.5 - ((20 - i) * 0.016 * speed) / ASPECT;
    air.sample(x, 0.5, t, t, ASPECT);
  }
  return air;
}

describe('the wake of the wand', () => {
  it('follows the tip: its speed is the hand\'s, in mirror heights per second', () => {
    const air = sweeping(1.2);
    expect(air.vx).toBeGreaterThan(1.0);
    expect(air.vx).toBeLessThan(1.25);
    expect(Math.abs(air.vy)).toBeLessThan(0.01);
    expect(air.stirring()).toBe(true);
  });

  it('carries the air beside the tip with it, and leaves the air far away alone', () => {
    const air = sweeping(1.2);
    const out = { x: 0, y: 0 };
    expect(air.windAt(0.5 * ASPECT, 0.5, 320, out)).toBe(true);
    expect(out.x).toBeGreaterThan(0.8);
    // Far from the wand the air is still.
    expect(air.windAt(0.5 * ASPECT + WAKE_RADIUS * 4, 0.5, 320, out)).toBe(false);
    // To the sides it curls: opposite ways above and below the path.
    const above = { x: 0, y: 0 }, below = { x: 0, y: 0 };
    air.windAt(0.5 * ASPECT, 0.5 - WAKE_RADIUS * 0.7, 320, above);
    air.windAt(0.5 * ASPECT, 0.5 + WAKE_RADIUS * 0.7, 320, below);
    expect(above.y * below.y).toBeLessThan(0);
  });

  it('dies away when the hand stops or the tip is lost, and ignores a tracker\'s jump', () => {
    const air = sweeping(1.2);
    air.lost();
    for (let t = 336; t < 1200; t += 16) air.update(t, 16, ASPECT);
    expect(air.speed).toBe(0);
    expect(air.stirring()).toBe(false);
    // A jump across the frame in one sample is capped, not taken for a gale.
    const jump = new Air();
    jump.sample(0.1, 0.5, 0, 0, ASPECT);
    jump.sample(0.9, 0.5, 16, 16, ASPECT);
    expect(jump.speed).toBeLessThanOrEqual(4);
  });

  it('swirls the particles near a passing wand, and leaves distant ones as they were', () => {
    const air = sweeping(1.2);
    const p = new ParticleSystem(createRandom(3), () => false);
    p.setAspect(ASPECT);
    // Mist goes wherever the air goes. One puff at the wand, one far off, both launched at no speed.
    p.spawn({ preset: 'mist', x: 0.5, y: 0.5, count: 1, speed: 0 });
    p.spawn({ preset: 'mist', x: 0.9, y: 0.9, count: 1, speed: 0 });
    const state = p as unknown as { vx: Float32Array };
    for (let i = 0; i < 6; i++) p.update(16, air, 320);
    expect(state.vx[0]).toBeGreaterThan(0.2);
    expect(Math.abs(state.vx[1])).toBeLessThan(0.01);
  });
});

describe('gusts and rings', () => {
  it('a gust pushes outward from where it began, as its front passes', () => {
    const air = new Air();
    air.gust(0.5, 0.5, 1, 0, 0.3, 400);
    const out = { x: 0, y: 0 };
    // 100 ms in, the front has run part of the way: a point just right of the centre is pushed right.
    expect(air.windAt(0.5 * ASPECT + 0.12, 0.5, 100, out)).toBe(true);
    expect(out.x).toBeGreaterThan(0);
    expect(Math.abs(out.y)).toBeLessThan(1e-6);
    // And it is over when its time is.
    air.update(500, 16, ASPECT);
    expect(air.active()).toBe(false);
    expect(air.windAt(0.5 * ASPECT + 0.12, 0.5, 500, out)).toBe(false);
  });

  it('merges rings asked for at the same place and moment, so a landing makes one ring', () => {
    const air = new Air();
    const ring = { x: 0.8, y: 0.7, color: '#FFFFFF', from: 0.02, to: 0.13, ms: 420 };
    expect(air.ring(ring, 0)).toBe(true);
    expect(air.ring({ ...ring, x: 0.81 }, 60)).toBe(false);
    // Somewhere else, it is its own ring.
    expect(air.ring({ ...ring, x: 0.3 }, 60)).toBe(true);
  });

  it(`starts no more than ${RINGS_PER_SECOND} rings in any second, whatever asks`, () => {
    const air = new Air();
    let started = 0;
    for (let i = 0; i < 12; i++) {
      // Different places each time, 80 ms apart: only the budget stops them.
      if (air.ring({ x: 0.1 + i * 0.07, y: 0.5, color: '#FFFFFF', from: 0.02, to: 0.1, ms: 300, alpha: 0.9 }, i * 80)) started++;
      air.update(i * 80, 80, ASPECT);
    }
    expect(started).toBe(RINGS_PER_SECOND);
    // A second later the budget is back.
    air.update(2000, 16, ASPECT);
    expect(air.ring({ x: 0.5, y: 0.5, color: '#FFFFFF', from: 0.02, to: 0.1, ms: 300 }, 2000)).toBe(true);
  });
});

describe('what a bolt throws off (Bolt.emit)', () => {
  const params: BoltParams = { from: 'tip', to: 'target', color: '#FF4040', width: 0.005, jagged: false, red: true };
  const fly = (bright: boolean, reduced: boolean) => {
    const air = new Air();
    const p = new ParticleSystem(createRandom(5), () => reduced);
    p.setAspect(ASPECT);
    const bolt = new Bolt('c1', params, { x: 0.2, y: 0.5 }, { x: 0.8, y: 0.6 }, 0, bright, 7);
    for (let t = 0; t <= BOLT_TRAVEL_MS + 32; t += 16) bolt.emit(t, p, air, ASPECT, reduced);
    return { air, count: p.count };
  };

  it('sheds sparks as it flies and lands with a burst, a ring and a gust, once', () => {
    const { air, count } = fly(true, false);
    expect(count).toBeGreaterThan(30);
    expect(air.active()).toBe(true);
    // A second ring at the same landing is refused: it already has one.
    expect(air.ring({ x: 0.8, y: 0.6, color: '#FFFFFF', from: 0.02, to: 0.1, ms: 300 }, BOLT_TRAVEL_MS + 40)).toBe(false);
  });

  it('refused by the flash budget, lands with a few sparks and nothing else', () => {
    const { air, count } = fly(false, false);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(15);
    expect(air.active()).toBe(false);
  });

  it('under reduced motion throws fewer sparks and moves no air', () => {
    const { air, count } = fly(true, true);
    expect(count).toBeLessThan(15);
    expect(air.active()).toBe(false);
  });
});

describe('the ward answers the wand (wardTouch)', () => {
  it('finds the wand at the rim, firmer the nearer it is, and nowhere else', () => {
    const at = wardTouch(100 + 200, 100, 100, 100, 200, 20);
    expect(at?.strength).toBeCloseTo(1, 6);
    expect(at?.angle).toBeCloseTo(0, 6);
    expect(wardTouch(100 + 210, 100, 100, 100, 200, 20)?.strength).toBeCloseTo(0.5, 6);
    // Inside the dome or well outside it, the ward is not touched.
    expect(wardTouch(100, 100, 100, 100, 200, 20)).toBeNull();
    expect(wardTouch(100 + 240, 100, 100, 100, 200, 20)).toBeNull();
  });
});
