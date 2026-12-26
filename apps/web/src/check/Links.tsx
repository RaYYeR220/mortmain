import { useState, type PointerEvent } from 'react';
import { dateOf, monthOf } from '../ui/format.js';

interface Props {
  links: number;
  /** Renewals that can still run. */
  left: number;
  start: number;
  every: number;
  ledger: number;
}

/** Every renewal of an address as one thin line: used ones, the current one, the ones to come. */
export function Links({ links, left, start, every, ledger }: Props) {
  const current = links - 1 - left;
  const [shown, setShown] = useState<number>();
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const { left: x, width } = event.currentTarget.getBoundingClientRect();
    setShown(Math.max(0, Math.min(links - 1, Math.floor(((event.clientX - x) / width) * links))));
  };
  const at = shown ?? current;
  const when = monthOf(dateOf(start + at * every, ledger));
  return (
    <figure className="links">
      <svg viewBox={`0 0 ${links} 40`} preserveAspectRatio="none" role="img" aria-label={`${links} renewals, ${left} still to come`} onPointerMove={point} onPointerLeave={() => setShown(undefined)}>
        {Array.from({ length: links }, (_, k) => (
          <rect key={k} x={k + 0.2} width={0.6} y={k === at ? 0 : 8} height={k === at ? 40 : 24} className={k < current ? 'used' : k === current ? 'current' : 'coming'} />
        ))}
      </svg>
      <figcaption>
        {at === current && shown === undefined ? `Renewal ${at} is the one in force.` : `Renewal ${at} ${at <= current ? 'opened' : 'opens'} around ${when}.`}{' '}
        {left} of {links - 1} are still to come.
      </figcaption>
    </figure>
  );
}
