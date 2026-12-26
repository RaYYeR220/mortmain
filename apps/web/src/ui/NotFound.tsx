import { Link } from 'wouter';

export function NotFound() {
  return (
    <section className="wrap page">
      <h1>There is no page here.</h1>
      <p className="lead">
        Looking for an address? <Link href="/a">Check it here.</Link>
      </p>
    </section>
  );
}
