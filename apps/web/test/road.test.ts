import { describe, expect, it } from 'vitest';
import { layRoad } from '../src/landing/roadLayout.js';

/** Width, height and where the text ends, as measured on the page. */
const SCREENS: [string, number, number, number][] = [
  ['laptop', 1440, 828, 503],
  ['large screen', 1920, 1008, 592],
  ['short window', 1366, 628, 470],
  ['phone', 390, 780, 500],
];

describe.each(SCREENS)('the road on a %s', (_, width, height, text) => {
  const { discs, horizon, flat } = layRoad(456, width, height, text);

  it('has one disc for every renewal, all of them on the ground and on the screen', () => {
    expect(discs).toHaveLength(456);
    for (const { x, y, radius } of discs) {
      expect(y).toBeGreaterThanOrEqual(horizon - 1);
      expect(y + radius * flat).toBeLessThan(height);
      expect(x - radius).toBeGreaterThan(0);
      expect(x + radius).toBeLessThan(width);
    }
  });

  it('starts below the text', () => {
    expect(horizon).toBeGreaterThan(text + 20);
  });

  it('gets smaller towards the horizon, in equal steps along the ground', () => {
    const steps = discs.slice(1).map((disc, n) => {
      const before = discs[n]!;
      expect(disc.scale).toBeLessThanOrEqual(before.scale + 1e-9);
      return Math.hypot(disc.x - before.x, (disc.y - before.y) / flat) / ((disc.scale + before.scale) / 2);
    });
    const sorted = [...steps].sort((a, b) => a - b);
    // Straight lines cut the bends a little short, so the steps are not exactly equal.
    expect(sorted.at(-1)! / sorted[sorted.length >> 1]!).toBeLessThan(1.05);
  });
});
