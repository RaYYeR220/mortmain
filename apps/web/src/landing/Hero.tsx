import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { Link } from 'wouter';
import { BORN, RENEWALS, daysUntil, opens } from './schedule.js';
import { Road, type Reading } from './road.js';

const LAST = RENEWALS - 1;

/** What the label next to a disc says: a title and a line below it. */
function words({ disc, why }: Reading): [string, string] {
  if (why === 'travelling') return [opens(disc), disc === LAST ? 'the last renewal' : `renewal ${disc}`];
  if (why === 'live') return [`Renewal ${disc} is in force`, `the next one opens in ${disc === 0 ? `${daysUntil(1)} days` : opens(disc + 1)}`];
  return [`Renewal ${disc}`, disc === 0 ? `ran when the address was born, ${BORN}` : `opens around ${opens(disc)}`];
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 23, PageDown: -23, Home: -LAST, End: LAST };

export function Hero() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const road = useRef<Road>(undefined);

  useEffect(() => {
    const [title, line] = [...label.current!.children] as [HTMLElement, HTMLElement];
    const describe = (reading: Reading) => {
      const [first, second] = words(reading);
      if (title.textContent !== first) title.textContent = first;
      if (line.textContent !== second) line.textContent = second;
    };
    const made = new Road({ canvas: canvas.current!, label: label.current!, end: end.current!, above: copy.current!, describe }, RENEWALS);
    road.current = made;
    const size = new ResizeObserver(() => made.resize());
    size.observe(canvas.current!);
    size.observe(copy.current!); // the web font changes its height
    const seen = new IntersectionObserver(([entry]) => (entry!.isIntersecting ? made.start() : made.stop()));
    seen.observe(canvas.current!);
    return () => {
      size.disconnect();
      seen.disconnect();
      made.stop();
    };
  }, []);

  const pointAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const disc = road.current!.find(event.clientX - left, event.clientY - top);
    event.currentTarget.style.cursor = disc >= 0 ? 'pointer' : '';
    road.current!.point(disc);
  };
  const step = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const by = STEPS[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const disc = Math.max(0, Math.min(LAST, road.current!.current + by));
    road.current!.point(disc);
    event.currentTarget.setAttribute('aria-valuenow', String(disc));
    event.currentTarget.setAttribute('aria-valuetext', words({ disc, why: 'pointed' }).join(' '));
  };

  return (
    <section className="hero">
      <canvas
        ref={canvas} tabIndex={0} role="slider" aria-label="Renewals of the address below"
        aria-valuemin={0} aria-valuemax={LAST} aria-valuenow={0} aria-valuetext={words({ disc: 0, why: 'pointed' }).join(' ')}
        onPointerMove={(e) => e.pointerType === 'mouse' && pointAt(e)} onPointerDown={pointAt}
        onPointerLeave={() => road.current!.point(-1)} onKeyDown={step} onBlur={() => road.current!.point(-1)}
      />
      <div className="copy wrap" ref={copy}>
        <h1><span>One address.</span> <span>A hundred years of deposits.</span></h1>
        <p className="sub">An address any exchange can pay, for your passkey wallet. Nobody holds a key to it. {RENEWALS} renewals are set up in advance, and anyone can press the next one.</p>
        <p className="actions">
          <Link className="button" href="/app">Get your address</Link>
          <a className="text" href="#steal">Here is the key. Take the money.</a>
        </p>
        <p className="proof">Live on Stellar mainnet · no server, no operator</p>
      </div>
      <div className="label" ref={label} aria-hidden="true"><b /><span /></div>
      <div className="end" ref={end} aria-hidden="true">{opens(LAST)}</div>
      <div className="wrap under">
        <span>The {RENEWALS} renewals of the address below, played faster than life.</span>
        <button type="button" className="text" onClick={() => road.current!.travel()}>Play all 100 years</button>
      </div>
    </section>
  );
}
