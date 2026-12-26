import type { LogEntry, StepName } from '../engine/journey.js';
import { short } from '../ui/format.js';
import { txUrl } from '../ui/links.js';

const TITLES: Record<StepName, string> = {
  'wallet-created': 'Wallet created',
  born: 'Address opened, its key dead from the start',
  armed: 'Forwarder allowed to deliver, to one wallet only',
  withdrawn: 'Exchange paid the address',
  delivered: 'Delivered to the wallet',
  'courier-opened': 'Courier opened, its key dead from the start',
  'courier-paid': 'Wallet paid the courier',
  'exchange-paid': 'Courier paid the exchange',
  'money-returned': 'Money returned to the wallet',
};

/** Every transaction of the trip, refused ones too. */
export function Log({ entries }: { entries: LogEntry[] }) {
  if (entries.length === 0) return <p className="muted">Every transaction will be listed here, with a link to the public explorer.</p>;
  return (
    <ol className="log">
      {entries.map(({ step, ok, hash, code }, i) => (
        <li key={`${hash}-${i}`} className={ok ? '' : 'refused'}>
          <span>{ok ? TITLES[step] : `${TITLES[step]}: refused`}</span>
          <span className="mono">{hash ? <a href={txUrl(hash)}>{short(hash)}</a> : null}{code ? ` ${code}` : ''}</span>
        </li>
      ))}
    </ol>
  );
}
