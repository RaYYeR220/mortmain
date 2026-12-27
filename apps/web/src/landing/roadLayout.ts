/** A round disc lying on the ground, as seen by somebody standing at the start of the road. */
export interface Disc {
  x: number;
  y: number;
  radius: number;
  /** 1 at the viewer's feet, close to 0 at the horizon. */
  scale: number;
}

export interface RoadLayout {
  width: number;
  height: number;
  horizon: number;
  /** Height of a disc divided by its width. */
  flat: number;
  discs: Disc[];
}

const SAMPLES = 4_000;

export const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

/**
 * A winding road from the bottom of the screen to the horizon, paved with `count` discs
 * at equal steps along the ground. It starts below `top`, where the text above it ends.
 */
export function layRoad(count: number, width: number, height: number, top: number): RoadLayout {
  const small = width < 760;
  const horizon = Math.round(Math.max(top + (small ? 34 : 40), height * 0.56));
  const depth = Math.min((height - horizon) * (small ? 0.76 : 0.79), height - horizon - (small ? 52 : 58));
  const swing = Math.min(width * 0.43, 800);
  const bends = small ? 7.6 : 6.9;
  const fall = small ? 3.15 : 3.4;
  const flat = small ? 0.46 : 0.4;

  // `t` goes from 0 at the viewer to 1 at the horizon. Height falls off exponentially with
  // it, and faster in the turns than on the straights, so that the bends stay round.
  const at = (t: number) => {
    const turn = -0.5 + Math.PI * bends * t * (0.9 + 0.1 * t);
    const far = clamp(t - (0.44 * Math.sin(2 * turn)) / (Math.PI * bends) - 0.0168, 0, 1);
    const scale = Math.exp(-fall * far);
    const reach = swing * scale ** (small ? 0.46 : 0.42) * (1 - 0.7 * t ** 4);
    return { scale, x: width / 2 + reach * Math.sin(turn), y: horizon + depth * (scale - 0.03 * t) };
  };

  // How far one has walked along the ground at each sample.
  const walked = new Float64Array(SAMPLES + 1);
  for (let i = 1, from = at(0); i <= SAMPLES; i++) {
    const to = at(i / SAMPLES);
    walked[i] = walked[i - 1]! + Math.hypot(to.x - from.x, (to.y - from.y) / flat) / ((to.scale + from.scale) / 2);
    from = to;
  }

  const step = walked[SAMPLES]! / (count - 1);
  let i = 0;
  const discs = Array.from({ length: count }, (_, n) => {
    while (i < SAMPLES - 1 && walked[i + 1]! < step * n) i++;
    const between = (step * n - walked[i]!) / (walked[i + 1]! - walked[i]! || 1);
    const { x, y, scale } = at((i + clamp(between, 0, 1)) / SAMPLES);
    return { x, y, scale, radius: Math.max(0.62, step * 0.405 * scale) };
  });
  return { width, height, horizon, flat, discs };
}
