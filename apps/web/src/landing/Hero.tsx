import { Link } from 'wouter';

export function Hero() {
  return (
    <section className="hero">
      <div className="wrap copy">
        <h1>An address with no key to steal.</h1>
        <p className="sub">Any exchange can pay it, and the money can only go to your passkey wallet.</p>
        <p className="actions">
          <Link className="button" href="/app">Create an address</Link>
          <a className="text" href="#steal">Here is the key. Take the money.</a>
        </p>
        <p className="proof">Live on Stellar testnet · 456 renewals, 100 years · no server, no operator</p>
      </div>
    </section>
  );
}
