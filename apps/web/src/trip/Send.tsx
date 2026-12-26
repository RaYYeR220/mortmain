import { useId, useState, type FormEvent } from 'react';
import type { Order } from '../engine/journey.js';
import { toStroops } from '../ui/format.js';

const MEMO_BYTES = 28;

/** What to send back to the exchange. */
export function Send({ asset, available, busy, onSend }: { asset: string; available: bigint | undefined; busy: boolean; onSend: (order: Order) => void }) {
  const [text, setText] = useState('5');
  const [memo, setMemo] = useState('1048576');
  const [refuse, setRefuse] = useState(false);
  const [problem, setProblem] = useState<string>();
  const id = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const stroops = toStroops(text);
    const wrong =
      stroops === undefined ? 'Type an amount above zero, with at most seven decimals.'
      : available !== undefined && stroops > available ? 'The wallet does not hold that much.'
      : !memo.trim() ? 'The exchange needs the memo to know whose money this is.'
      : new TextEncoder().encode(memo.trim()).length > MEMO_BYTES ? `A memo holds at most ${MEMO_BYTES} bytes.`
      : undefined;
    setProblem(wrong);
    if (!wrong && stroops !== undefined) onSend({ amount: String(stroops), memo: memo.trim(), refuse });
  };

  return (
    <form className="send" onSubmit={submit} noValidate>
      <div className="fields">
        <label htmlFor={`${id}-amount`}>Amount in {asset}
          <input id={`${id}-amount`} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <label htmlFor={`${id}-memo`}>Memo from the exchange
          <input id={`${id}-memo`} value={memo} onChange={(e) => setMemo(e.target.value)} />
        </label>
      </div>
      <label className="choice">
        <input type="checkbox" checked={refuse} onChange={(e) => setRefuse(e.target.checked)} />
        Send it to an exchange that does not accept {asset}, to see the money come back (takes about 2 minutes)
      </label>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="button" disabled={busy}>{busy ? 'On its way…' : 'Send with the passkey'}</button>
    </form>
  );
}
