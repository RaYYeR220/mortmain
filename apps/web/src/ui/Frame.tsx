import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { REPO } from './links.js';

/** What every page has around it. */
export function Frame({ children }: { children: ReactNode }) {
  const [path] = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  return (
    <>
      <a className="skip" href="#main">Skip to the page</a>
      <header className="nav wrap">
        <Link className="brand" href="/">
          <img src="/favicon.svg" width="24" height="22" alt="" />
          Mortmain
        </Link>
        <nav aria-label="Main">
          <Link href="/a">Check an address</Link>
          <a href={`${REPO}/blob/main/proof/README.md`}>Proof</a>
          <a href={REPO}>Code</a>
        </nav>
        <Link className="button small quiet" href="/app">Try it</Link>
      </header>
      <main id="main">{children}</main>
      <footer className="foot">
        <div className="wrap">
          <p>Stellar testnet. No real money is involved anywhere on this site.</p>
          <p>
            <a href={`${REPO}/blob/main/SPEC.md`}>Specification</a>
            <a href={`${REPO}/blob/main/SECURITY.md`}>Security</a>
            <a href={`${REPO}/blob/main/CLAIMS.md`}>What we claim</a>
          </p>
        </div>
      </footer>
    </>
  );
}
