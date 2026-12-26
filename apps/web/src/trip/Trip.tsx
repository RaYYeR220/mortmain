import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { Journey, type Action, type JourneyState, type StepName } from '../engine/journey.js';
import { WITHDRAWAL, operations } from '../engine/testnet.js';
import { passkeysWork } from '../engine/wallet.js';
import { Copy, Id } from '../ui/Id.js';
import { amount } from '../ui/format.js';
import { Log } from './Log.js';
import { Send } from './Send.js';
import { useBalances } from './useBalances.js';

const SAVED = 'mortmain-trip';
const journey = new Journey(operations, {
  load: () => localStorage.getItem(SAVED),
  save: (text) => localStorage.setItem(SAVED, text),
});

function Step({ n, title, state, children }: { n: number; title: string; state: 'done' | 'now' | 'later'; children?: ReactNode }) {
  return (
    <li className={`step ${state}`} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="n" aria-hidden="true">{n}</span>
      <div>
        <h2>{title}{state === 'done' && <span className="sr">, done</span>}</h2>
        {state !== 'later' && children}
      </div>
    </li>
  );
}

function Go({ action, state, onClick, waiting, children }: { action: Action; state: JourneyState; onClick: () => void; waiting: string; children: ReactNode }) {
  return (
    <button type="button" className="button" disabled={!!state.busy} onClick={onClick}>
      {state.busy === action ? waiting : children}
    </button>
  );
}

function OwnWallet({ disabled }: { disabled: boolean }) {
  const [address, setAddress] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void journey.useWallet(address.trim());
  };
  return (
    <form className="own" onSubmit={submit}>
      <label htmlFor="own-wallet">Or paste the address of a wallet you have on testnet</label>
      <div className="row">
        <input id="own-wallet" className="mono" placeholder="C…" value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} autoComplete="off" />
        <button className="button quiet" disabled={disabled || !address.trim()}>Use it</button>
      </div>
    </form>
  );
}

export default function Trip() {
  const state = useSyncExternalStore(journey.subscribe, journey.get);
  const { trip, busy, problem } = state;
  const { accounts, wallet, deposit, courier, log } = trip;
  const balances = useBalances(trip);
  const did = (step: StepName) => log.some((entry) => entry.step === step && entry.ok);
  const asset = accounts?.asset ?? 'USDC';

  useEffect(() => {
    journey.prepare();
    void journey.resume();
  }, []);

  const finished = [!!wallet, !!deposit, did('withdrawn'), did('delivered'), !!courier?.outcome];
  const now = finished.indexOf(false);
  const stateOf = (step: number) => (finished[step] ? 'done' : step === now ? 'now' : 'later');
  const trouble = (action: Action) => problem?.action === action && <p className="problem" role="alert">{problem.message}</p>;

  return (
    <div className="wrap page trip">
      <h1>From an exchange to a passkey wallet, and back</h1>
      <p className="lead">Everything below happens for real on Stellar testnet, signed in this browser with free test accounts. No sign-up, and nothing to pay.</p>

      <dl className="places" aria-label="Where the money is">
        <div><dt>Test exchange</dt><dd data-testid="at-exchange">{balances.exchange === undefined ? '–' : `${amount(balances.exchange)} ${asset}`}</dd></div>
        <div><dt>Deposit address</dt><dd data-testid="at-deposit">{balances.deposit === undefined ? '–' : `${amount(balances.deposit)} ${asset}`}</dd></div>
        <div><dt>Your wallet</dt><dd data-testid="at-wallet">{balances.wallet === undefined ? '–' : `${amount(balances.wallet)} ${asset}`}</dd></div>
      </dl>

      <div className="columns">
        <ol className="steps">
          <Step n={1} title="Make a wallet" state={stateOf(0)}>
            {wallet ? (
              <p><Id id={wallet.address} /> {wallet.passkey ? 'Its only key is the passkey on this device.' : 'Your own wallet. Money can go there, but this page cannot pay from it.'}</p>
            ) : (
              <>
                <p>A smart wallet with no seed phrase. Your fingerprint, face or PIN signs for it.</p>
                {passkeysWork()
                  ? <Go action="wallet" state={state} onClick={journey.createWallet} waiting="Creating the wallet…">Create one with a passkey</Go>
                  : <p className="note">This browser has no passkeys, so paste a wallet instead.</p>}
                <OwnWallet disabled={!!busy} />
              </>
            )}
            {trouble('wallet')}
          </Step>

          <Step n={2} title="Open a deposit address for it" state={stateOf(1)}>
            {deposit ? (
              <>
                <p className="wrap-anywhere"><Id id={deposit.address} full /></p>
                <p>This is what you would paste into the exchange. Its private key is <span className="mono wrap-anywhere">{deposit.deadKey}</span> <Copy text={deposit.deadKey} /> and it opens nothing, so we can show it.</p>
                <p><Link href={`/a/${deposit.address}`}>Check every guarantee yourself</Link></p>
              </>
            ) : (
              <>
                <p>Two transactions: one opens the account and kills its key, the other lets the forwarder deliver to your wallet and nowhere else.</p>
                <Go action="deposit" state={state} onClick={journey.openDeposit} waiting={did('born') ? 'Letting the forwarder in…' : 'Opening the address…'}>Open the address</Go>
              </>
            )}
            {trouble('deposit')}
          </Step>

          <Step n={3} title="Let the exchange pay it" state={stateOf(2)}>
            {did('withdrawn') ? (
              <p>The exchange sent {WITHDRAWAL} {asset}, an ordinary payment to an ordinary account.</p>
            ) : (
              <>
                <p>The test exchange is an ordinary testnet account that this page made for you. No real exchange is involved.</p>
                <Go action="withdraw" state={state} onClick={journey.withdraw} waiting="The exchange is paying…">Withdraw {WITHDRAWAL} {asset} to the address</Go>
              </>
            )}
            {trouble('withdraw')}
          </Step>

          <Step n={4} title="Deliver it" state={stateOf(3)}>
            {did('delivered') ? (
              <p>The money is in your wallet. Whoever presses this button, that is the only place it can go.</p>
            ) : (
              <>
                <p>Anybody may do this, for you or for a stranger. Here a throwaway account does it and pays the fee.</p>
                <Go action="deliver" state={state} onClick={journey.deliver} waiting="Delivering…">Deliver to the wallet</Go>
              </>
            )}
            {trouble('deliver')}
          </Step>

          <Step n={5} title="Send some back, with a memo" state={stateOf(4)}>
            {courier?.outcome ? (
              <p data-testid="outcome">
                {courier.outcome === 'delivered'
                  ? `The exchange received ${amount(BigInt(courier.amount))} ${asset} with the memo “${courier.memo}”, so it knows whose money it is. The courier deleted itself.`
                  : `The exchange could not take the payment, so ${amount(BigInt(courier.amount))} ${asset} went back to your wallet.`}
              </p>
            ) : courier ? (
              <>
                <p>The courier <Id id={courier.address} /> {courier.refuse ? 'is waiting to return the money.' : 'is on its way to the exchange.'} You can close this page: it continues when you come back.</p>
                {!busy && <Go action="send" state={state} onClick={journey.resume} waiting="On its way…">Continue</Go>}
              </>
            ) : wallet?.passkey ? (
              <>
                <p>Exchanges need a memo, and a smart wallet cannot attach one. The wallet pays a courier that can.</p>
                <Send asset={asset} available={balances.wallet} busy={busy === 'send'} onSend={journey.send} />
              </>
            ) : (
              <p>This needs a wallet made on this page. For your own there is <code className="mono">mortmain send</code> in the command line tool.</p>
            )}
            {trouble('send')}
          </Step>
        </ol>

        <aside aria-label="Transactions">
          <h2>What happened on the network</h2>
          <Log entries={log} />
          {!busy && (now === -1 || !courier) && log.length > 0 && (
            <button type="button" className="text" onClick={journey.reset}>Start again</button>
          )}
        </aside>
      </div>
    </div>
  );
}
