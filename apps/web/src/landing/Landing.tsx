import { Link } from 'wouter';
import { missed, passed, seconds } from '../../../../proof/recorded.json';
import example from '../../../../examples/deposit-address.ts?raw';
import { REPO } from '../ui/links.js';
import { Hero } from './Hero.js';
import { Theft } from './Theft.js';

const HOW = [
  ['It is born without an owner.', 'One transaction creates the account and sets the weight of its own key to 0. There is no moment at which the key could have been used.'],
  ['It can still do one thing.', 'A Stellar account can accept a transaction it named in advance, without a signature. The birth names the first renewal and the one after it.'],
  ['A renewal lets one contract deliver.', 'The contract knows a single wallet for each address and can never be told another. Permissions end after 180 days, so each renewal also names the next: 456 of them, one every 80 days.'],
  ['Anybody can press the button.', 'All 456 follow from public data. If we disappear, any stranger can work them out, run the one that is due and deliver the money.'],
] as const;

export function Landing() {
  return (
    <>
      <Hero />
      <Theft />
      <section className="wrap section" aria-labelledby="why-title">
        <h2 id="why-title">Exchanges cannot pay the safest wallets</h2>
        <p className="lead">A passkey wallet on Stellar is a contract. An exchange can only withdraw to a classic account. On December 25, 2026, 47,770 contracts held 131 million USDC on Stellar, and an ordinary withdrawal could reach none of them.</p>
        <p className="small-print">Counts every contract, not only wallets. <a href="https://horizon.stellar.org/assets?asset_code=USDC&asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN">Today’s numbers</a></p>
      </section>
      <section className="wrap section" aria-labelledby="how-title">
        <h2 id="how-title">How an address works without a key</h2>
        <ol className="how">
          {HOW.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
        </ol>
      </section>
      <section className="wrap section" aria-labelledby="back-title">
        <h2 id="back-title">And back to the exchange</h2>
        <p className="lead">An exchange tells its customers apart by a memo, and a contract wallet cannot attach one. So the wallet pays a courier: an account that can only make this one payment, memo included, and then deletes itself. If the exchange cannot take the money, it goes back to the wallet.</p>
        <p className="actions"><Link className="button" href="/app">Try the whole trip</Link></p>
      </section>
      <section className="wrap section" aria-labelledby="build-title">
        <h2 id="build-title">For wallet teams</h2>
        <p className="lead">One call gives your user an address to paste into a withdrawal page. The exchange has nothing to do.</p>
        <pre className="code" tabIndex={0}><code>{example.trim()}</code></pre>
        <p><a href={REPO}>Read the code</a>, or run <code className="mono">npm run prove</code> in it: {passed} of {passed + missed} claims, attacks included, checked against the live network in about {seconds} seconds.</p>
      </section>
      <section className="wrap section" aria-labelledby="limits-title">
        <h2 id="limits-title">What to know first</h2>
        <ul className="limits">
          <li>Its renewals are fixed at birth. A future change of the Stellar protocol could make the later ones fail. They have wide margins, not a guarantee.</li>
          <li>Somebody has to press the button. After two missed renewals in a row deliveries pause, and the money waits until anybody catches up.</li>
          <li>6 XLM stay on the address for good.</li>
          <li>No real exchange took part, and nobody outside the project has audited it.</li>
        </ul>
        <p><a href={`${REPO}/blob/main/SECURITY.md`}>Everything we attacked, and what can go wrong</a></p>
      </section>
    </>
  );
}
