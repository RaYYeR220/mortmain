import { useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import demo from '../../../../proof/demo.json';
import type { Attempt, Theft as Kind } from '../engine/theft.js';
import { Copy, Id } from '../ui/Id.js';
import { amount, toStroops } from '../ui/format.js';

const THEFTS: { kind: Kind; label: string; signs: string }[] = [
  { kind: 'take', label: 'Send the money to me', signs: 'a payment of everything on the address' },
  { kind: 'revive', label: 'Give the key its power back', signs: 'a change of the key’s weight from 0 to 1' },
  { kind: 'approve', label: 'Let me withdraw it later', signs: 'a permission for me on the USDC contract' },
  { kind: 'delete', label: 'Close the account and keep what is in it', signs: 'a merge of the account into mine' },
];

/** Everything here needs the Stellar SDK, which arrives with the first use. */
const tools = async () => {
  const [{ Keypair }, { attempt }, visitor, { usdc }] = await Promise.all([
    import('@stellar/stellar-sdk'),
    import('../engine/theft.js'),
    import('../engine/visitor.js'),
    import('mortmain-sdk'),
  ]);
  return { ...visitor, attempt, usdc, thief: () => Keypair.random().publicKey() };
};

/** Asked of Horizon directly, so that a visitor who only reads never downloads the SDK. */
async function balanceNow(): Promise<bigint> {
  const response = await fetch(`https://horizon-testnet.stellar.org/accounts/${demo.address}`);
  const account: { balances: { asset_code?: string; balance: string }[] } = await response.json();
  return toStroops(account.balances.find((held) => held.asset_code === 'USDC')?.balance ?? '') ?? 0n;
}

interface Tried extends Attempt {
  kind: Kind;
  seconds: number;
}

/** The published key of a live address, and four real ways to steal with it. */
export function Theft() {
  const [kind, setKind] = useState<Kind>('take');
  const [held, setHeld] = useState<bigint>();
  const [busy, setBusy] = useState<'theft' | 'top-up'>();
  const [tried, setTried] = useState<Tried>();
  const [problem, setProblem] = useState<string>();

  const readBalance = useCallback(async () => {
    const { client, usdc } = await tools();
    setHeld(await client.balance(demo.address, usdc(client.net)));
  }, []);
  useEffect(() => {
    balanceNow().then(setHeld, () => {}); // The balance is a detail. The theft reports its own problems.
  }, []);

  const run = async (what: 'theft' | 'top-up', work: () => Promise<void>) => {
    setBusy(what);
    setProblem(undefined);
    try {
      await work();
      await readBalance();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Stellar testnet did not answer. Try again.');
    }
    setBusy(undefined);
  };

  const steal = () =>
    run('theft', async () => {
      const { attempt, client, thief } = await tools();
      const started = performance.now();
      const result = await attempt(client, kind, { deadKey: demo.deadKey, thief: thief() });
      setTried({ ...result, kind, seconds: (performance.now() - started) / 1000 });
    });

  const refill = () =>
    run('top-up', async () => {
      const { topUp } = await tools();
      const { ok, code } = await topUp(demo.address);
      if (!ok) setProblem(`Nobody sells testnet dollars right now (${code}). The key still opens nothing.`);
    });

  return (
    <section className="wrap section theft" id="steal" aria-labelledby="steal-title">
      <div>
        <h2 id="steal-title">Take the money</h2>
        <p className="lead">This is the real private key of a live testnet address. Pick a way to rob it. Your browser signs with the key and sends it to the network.</p>
        <dl className="facts">
          <div><dt>Private key, public on purpose</dt><dd className="mono wrap-anywhere">{demo.deadKey} <Copy text={demo.deadKey} /></dd></div>
          <div><dt>Address</dt><dd><Id id={demo.address} /></dd></div>
          <div><dt>On it now</dt><dd aria-live="polite" data-testid="held">{held === undefined ? '…' : `${amount(held)} USDC`}</dd></div>
        </dl>
        {held === 0n && (
          <p className="note">
            Somebody pressed deliver, so the money went to its wallet, the only place it can go.{' '}
            <button type="button" className="text" disabled={!!busy} onClick={refill}>{busy === 'top-up' ? 'Buying dollars…' : 'Put 25 USDC back'}</button>
          </p>
        )}
      </div>
      <div className="panel" onPointerEnter={tools} onFocus={tools}>
        <fieldset disabled={!!busy}>
          <legend>How do you want to do it?</legend>
          {THEFTS.map((theft) => (
            <label key={theft.kind} className="choice">
              <input type="radio" name="theft" checked={kind === theft.kind} onChange={() => setKind(theft.kind)} />
              {theft.label}
            </label>
          ))}
        </fieldset>
        <button type="button" className="button" disabled={!!busy} onClick={steal}>{busy === 'theft' ? 'Asking the network…' : 'Try it'}</button>
        <div className="answer" role="status" data-testid="answer">
          {tried && !busy && (
            <>
              <p className={tried.receipt.ok ? 'verdict bad' : 'verdict'}><span className="mono">{tried.receipt.code ?? 'accepted'}</span></p>
              <p>
                You signed {THEFTS.find((t) => t.kind === tried.kind)!.signs}. The network answered in {tried.seconds.toFixed(1)} s
                {tried.receipt.ok ? '. This should not have worked: please tell us.' : ': this key has a weight of 0, so its signature counts for nothing.'}
              </p>
              <p><Copy text={tried.xdr} label="Copy the signed transaction" /> and send it yourself, for example from <a href="https://lab.stellar.org/transaction/submit">Stellar Lab</a>.</p>
            </>
          )}
          {!tried && !busy && !problem && <p className="muted">What the network says appears here. It is the real one, not a replay.</p>}
          {problem && <p className="problem">{problem}</p>}
        </div>
      </div>
      <p className="after">Then see why: <Link href={`/a/${demo.address}`}>everything this address can ever do</Link>.</p>
    </section>
  );
}
