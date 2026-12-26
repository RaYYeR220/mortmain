import { Asset, StrKey } from '@stellar/stellar-sdk';
import { audit, due, loadChain, usdc, type AuditReport, type Receipt } from 'mortmain-sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import demo from '../../../../proof/demo.json';
import { client, deliver, renewEarly, renewNow } from '../engine/visitor.js';
import { explain } from '../engine/journey.js';
import { Id, WithIds } from '../ui/Id.js';
import { amount, dateOf, dayOf, short } from '../ui/format.js';
import { txUrl } from '../ui/links.js';
import { Links } from './Links.js';

const VERDICTS: Record<AuditReport['verdict'], string> = {
  sound: 'Sound',
  warning: 'Holds, with something to know',
  unverified: 'Could not be fully checked',
  broken: 'Do not send money here',
  'not-mortmain': 'Not a Mortmain address',
};
const MARKS = { pass: 'Holds', warn: 'Note', fail: 'Fails', unknown: 'Unknown' } as const;

interface Seen {
  report: AuditReport;
  waiting: { code: string; stroops: bigint }[];
}

function Ask() {
  const [, go] = useLocation();
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const address = text.trim();
    if (StrKey.isValidEd25519PublicKey(address)) go(`/a/${address}`);
    else if (StrKey.isValidContract(address)) setWrong('That is a wallet. Paste the deposit address in front of it, which starts with G.');
    else if (StrKey.isValidEd25519SecretSeed(address)) setWrong('That is a private key. Paste the address, which starts with G.');
    else setWrong('That is not a Stellar address. Check it for a typo.');
  };
  return (
    <form className="ask" onSubmit={submit} noValidate>
      <label htmlFor="ask">Deposit address on testnet</label>
      <div className="row">
        <input id="ask" className="mono" placeholder="G…" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoComplete="off" />
        <button className="button">Check it</button>
      </div>
      {wrong && <p className="problem" role="alert">{wrong}</p>}
      <p className="muted">No address at hand? <button type="button" className="text" onClick={() => go(`/a/${demo.address}`)}>Check the one whose key we published</button></p>
    </form>
  );
}

async function look(address: string): Promise<Seen> {
  const assets = [usdc(client.net), Asset.native()];
  const [report, ...held] = await Promise.all([audit(client, address), ...assets.map((asset) => client.balance(address, asset))]);
  const floor = report.plan?.floor ?? 0n;
  const [dollars = 0n, xlm = 0n] = held;
  const waiting = [
    { code: 'USDC', stroops: dollars },
    { code: 'XLM', stroops: xlm > floor ? xlm - floor : 0n },
  ].filter(({ stroops }) => stroops > 0n);
  return { report, waiting };
}

/** Whether the network would accept a renewal right now. */
async function renewalOpen(address: string, ledger: number): Promise<boolean> {
  const [chain, account] = await Promise.all([loadChain(client, address), client.account(address)]);
  return !!chain && !!account && due(chain, account.sequence, ledger).length > 0;
}

function Actions({ address, seen, onDone }: { address: string; seen: Seen; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState<'deliver' | 'renew'>();
  const [receipts, setReceipts] = useState<Receipt[]>();
  const [problem, setProblem] = useState<string>();
  const [renewable, setRenewable] = useState(false);
  const { report, waiting } = seen;

  useEffect(() => {
    renewalOpen(address, report.ledger).then(setRenewable, () => setRenewable(false));
  }, [address, report]);

  const press = async (what: 'deliver' | 'renew', work: (address: string) => Promise<Receipt[]>) => {
    setBusy(what);
    setProblem(undefined);
    setReceipts(undefined);
    try {
      setReceipts(await work(address));
      await onDone();
    } catch (error) {
      setProblem(explain(error));
    }
    setBusy(undefined);
  };

  const next = report.nextOpensAt;
  return (
    <section aria-labelledby="press-title">
      <h2 id="press-title">Press a button for a stranger</h2>
      <p>These work for anybody. A free test account pays the fee, and the money can only go to {report.plan ? <Id id={report.plan.to} /> : 'one wallet'}.</p>
      <p className="actions">
        <button type="button" className="button" disabled={!!busy || waiting.length === 0} onClick={() => press('deliver', deliver)}>
          {busy === 'deliver' ? 'Delivering…' : waiting.length > 0 ? `Deliver ${waiting.map((w) => `${amount(w.stroops)} ${w.code}`).join(' and ')}` : 'Nothing to deliver'}
        </button>
        <button type="button" className="button quiet" disabled={!!busy || (!renewable && next === undefined)} onClick={() => press('renew', renewable ? renewNow : renewEarly)}>
          {busy === 'renew' ? 'Asking the network…' : renewable ? 'Renew' : 'Renew too early'}
        </button>
      </p>
      {!renewable && next !== undefined && next > report.ledger && <p className="muted">The next renewal opens around {dayOf(dateOf(next, report.ledger))}. Before that the network refuses it, which you can try.</p>}
      <div role="status">
        {receipts?.map(({ ok, hash, code }) => (
          <p key={hash}>
            {ok ? <>Done: <a className="mono" href={txUrl(hash)}>{short(hash)}</a></> : <>The network said <span className="mono">{code}</span>.{code !== 'tx_too_early' && ' Somebody may have been faster.'}</>}
          </p>
        ))}
        {problem && <p className="problem">{problem}</p>}
      </div>
    </section>
  );
}

export default function Check({ address }: { address: string }) {
  const [seen, setSeen] = useState<Seen>();
  const [problem, setProblem] = useState<string>();
  const valid = StrKey.isValidEd25519PublicKey(address);

  const refresh = useCallback(async () => setSeen(await look(address)), [address]);
  const start = useCallback(() => {
    setProblem(undefined);
    refresh().catch((error) => setProblem(explain(error)));
  }, [refresh]);
  useEffect(() => {
    if (valid) start();
  }, [valid, start]);

  if (!valid) {
    return (
      <div className="wrap page">
        <h1>Check an address</h1>
        <p className="lead">Before you send money to a deposit address, see for yourself what it can and cannot do. Every check reads the network, not what its creator says.</p>
        {address && <p className="problem" role="alert">“{address.slice(0, 80)}” is not a deposit address. They start with G and have 56 characters.</p>}
        <Ask />
      </div>
    );
  }

  const { report } = seen ?? {};
  return (
    <div className="wrap page check">
      <h1 className={report ? `verdict-${report.verdict}` : ''} aria-live="polite">{report ? VERDICTS[report.verdict] : problem ? 'No answer' : 'Checking…'}</h1>
      <p className="wrap-anywhere"><Id id={address} full /></p>
      {problem && <p className="problem" role="alert">{problem} <button type="button" className="text" onClick={start}>Try again</button></p>}
      {!report && !problem && <p className="muted">Working out all its renewals from public data and comparing them with the network. This takes a few seconds.</p>}
      {report && (
        <>
          <p className="lead">{report.summary}</p>
          {report.plan && report.linksLeft !== undefined && (
            <Links links={report.plan.links} left={report.linksLeft} start={report.plan.start} every={report.plan.every} ledger={report.ledger} />
          )}
          {report.checks.length > 0 && (
            <section aria-labelledby="checks-title">
              <h2 id="checks-title">What was checked</h2>
              <ul className="checks">
                {report.checks.map(({ id, status, title, detail }) => (
                  <li key={id} className={status}>
                    <span className="mark">{MARKS[status]}</span>
                    <div><h3>{title}</h3><p><WithIds text={detail} /></p></div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {seen && report.plan && report.verdict !== 'broken' && <Actions address={address} seen={seen} onDone={refresh} />}
          {report.verdict === 'not-mortmain' && <Ask />}
        </>
      )}
    </div>
  );
}
