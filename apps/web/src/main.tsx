import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import { Landing } from './landing/Landing.js';
import { Frame } from './ui/Frame.js';
import { NotFound } from './ui/NotFound.js';
import './styles/base.css';

// Both need the Stellar SDK. The landing page is readable before any of it arrives.
const Trip = lazy(() => import('./trip/Trip.js'));
const Check = lazy(() => import('./check/Check.js'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Frame>
      <Suspense fallback={<p className="wrap loading">Loading the Stellar tools…</p>}>
        <Switch>
          <Route path="/" component={Landing} />
          <Route path="/app" component={Trip} />
          <Route path="/a/:address?">{({ address }) => <Check key={address} address={address ?? ''} />}</Route>
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </Frame>
  </StrictMode>,
);
