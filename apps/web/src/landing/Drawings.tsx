import type { ReactNode } from 'react';

/** The same discs as on the road above, a few at a time. */
const Scene = ({ size, title, wide, children }: { size: [number, number]; title: string; wide?: boolean; children: ReactNode }) => (
  <svg className={wide ? 'drawing wide' : 'drawing'} viewBox={`0 0 ${size[0]} ${size[1]}`} role="img" aria-label={title}>{children}</svg>
);
const Disc = ({ x, y = 84, r = 24, kind = '' }: { x: number; y?: number; r?: number; kind?: string }) => (
  <ellipse className={`disc ${kind}`} cx={x} cy={y} rx={r} ry={r * 0.4} />
);

export const NoOwner = () => (
  <Scene size={[260, 116]} title="A disc, and a key above it that does not reach it">
    <Disc x={56} kind="live" />
    <path className="line dashed" d="M56 52v18" />
    <g className="line" transform="translate(56 30)">
      <circle cx="-17" cy="0" r="8" />
      <path d="M-9 0h31m-8 0v7m-7-7v5" />
    </g>
    <text x={96} y={35}>weight 0</text>
  </Scene>
);

export const OneThing = () => (
  <Scene size={[260, 116]} title="A lit disc that names the next one">
    <path className="line faint" d="M40 84H250" />
    <Disc x={204} r={20} kind="faint" />
    <Disc x={128} r={22} kind="next" />
    <Disc x={48} kind="live" />
    <path className="line" d="M56 70C70 44 106 44 119 66m1-8-1 9-8-4" />
    <text x={64} y={32}>by its hash</text>
  </Scene>
);

export const OneWallet = () => (
  <Scene size={[260, 116]} title="Money goes from the address through the contract into one wallet">
    <path className="line" d="M76 84h34m-6-5 7 5-7 5M152 84h34m-6-5 7 5-7 5" />
    <Disc x={48} kind="live" />
    <rect className="box" x={114} y={66} width={36} height={36} rx={9} />
    <rect className="box" x={190} y={66} width={56} height={36} rx={11} />
    <circle className="dot" cx={234} cy={84} r={3} />
    <text x={48} y={46} textAnchor="middle">G…</text>
    <text x={132} y={46} textAnchor="middle">contract</text>
    <text x={218} y={46} textAnchor="middle">C…</text>
  </Scene>
);

export const AnyHand = () => (
  <Scene size={[260, 116]} title="Many strangers, any of whom can light the next disc">
    <path className="line faint" d="M24 24 118 78M66 20l56 57M112 18l14 58M158 20l-26 56M202 24l-62 54" />
    {[[24, 22], [66, 18], [112, 16], [202, 22]].map(([x, y]) => <circle key={x} className="dot" cx={x} cy={y} r={4} />)}
    <path className="line lit" d="M158 20l-26 56" />
    <circle className="dot lit" cx={158} cy={18} r={5} />
    <Disc x={128} kind="live" />
    <Disc x={48} kind="spent" />
    <Disc x={208} kind="faint" />
  </Scene>
);

/** A payment goes from the wallet into the courier, picks up its memo and leaves for the exchange. */
export const Courier = () => (
  <Scene wide size={[560, 230]} title="The wallet pays a courier, which pays the exchange with a memo and disappears. If that fails, the money goes back.">
    <path className="line faint" d="M108 140H226M334 140h112" />
    <path className="line dashed" d="M280 168c-8 46-196 50-204 10m-5 8 5-9 9 6" />
    <rect className="box" x={28} y={112} width={80} height={56} rx={15} />
    <circle className="dot" cx={92} cy={140} r={4} />
    <Disc x={280} y={140} r={54} kind="courier" />
    <path className="line" d="M280 116V82" />
    <rect className="box" x={204} y={46} width={152} height={36} rx={10} />
    <rect className="box" x={450} y={112} width={82} height={56} rx={9} />
    <path className="line" d="M470 154v-16m14 16v-27m14 27v-20m14 20v-32" />
    <circle className="money" cx={0} cy={0} r={7} />
    <text x={68} y={98} textAnchor="middle">wallet</text>
    <text x={280} y={70} textAnchor="middle" className="ink">memo 1048576</text>
    <text x={491} y={98} textAnchor="middle">exchange</text>
    <text x={178} y={222} textAnchor="middle">refused? back it goes</text>
  </Scene>
);
