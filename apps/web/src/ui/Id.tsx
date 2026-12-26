import { useEffect, useState } from 'react';
import { short } from './format.js';
import { addressUrl } from './links.js';

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
  return (
    <button type="button" className="copy-button" onClick={copy} aria-live="polite">
      {copied ? 'Copied' : label}
    </button>
  );
}

const IDS = /([GC][A-Z2-7]{55}|\b[0-9a-f]{64}\b)/;

/** Text in which addresses are shortened to links and hashes are shortened. */
export function WithIds({ text }: { text: string }) {
  return text.split(IDS).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.length === 64) return <span key={i} className="mono" title={part}>{short(part)}</span>;
    return <a key={i} className="mono" href={addressUrl(part)} title={part}>{short(part)}</a>;
  });
}

/** An address or a key: in full where there is room, always copied in full. */
export function Id({ id, full = false, link = true }: { id: string; full?: boolean; link?: boolean }) {
  const text = full ? id : short(id);
  return (
    <span className="id">
      {link ? <a className="mono" href={addressUrl(id)} title={id}>{text}</a> : <span className="mono" title={id}>{text}</span>}
      <Copy text={id} />
    </span>
  );
}
