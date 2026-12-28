import { expect, test as base, type Page } from '@playwright/test';
import demo from '../../../proof/demo.json' with { type: 'json' };
import mainnet from '../../../proof/mainnet.json' with { type: 'json' };

/** Every page gets a fingerprint reader that always says yes, and may not log an error. */
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const device = await page.context().newCDPSession(page);
    await device.send('WebAuthn.enable');
    await device.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
        isUserVerified: true, automaticPresenceSimulation: true,
      },
    });
    await use(page);
    expect(errors).toEqual([]);
  },
});

const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).click();

/** Up to the point where the wallet holds the money the exchange sent. */
async function receive(page: Page) {
  await page.goto('/app');
  await press(page, 'Create one with a passkey');
  await press(page, 'Open the address');
  await press(page, /^Withdraw 25/);
  await press(page, 'Deliver to the wallet');
  await expect(page.getByTestId('at-wallet')).toContainText('25');
}

test('the published key steals nothing, four times', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('held')).toContainText('USDC');
  const before = await page.getByTestId('held').textContent();
  for (const way of ['Send the money to me', 'Give the key its power back', 'Let me withdraw it later', /^Close the account/]) {
    await page.getByRole('radio', { name: way }).check();
    await press(page, 'Try it');
    await expect(page.getByTestId('answer')).toContainText('tx_bad_auth');
  }
  await expect(page.getByTestId('held')).toHaveText(before!);
});

test('exchange to passkey wallet and back, and the address passes its audit', async ({ page }) => {
  await receive(page);
  await page.getByLabel('Memo from the exchange').fill('user 42');
  await press(page, 'Send with the passkey');
  await expect(page.getByTestId('outcome')).toContainText('received 5');
  await expect(page.getByTestId('outcome')).toContainText('user 42');
  await expect(page.getByTestId('at-wallet')).toContainText('20');
  await page.getByRole('link', { name: 'Check every guarantee yourself' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sound on testnet');
});

test('a reload in the middle of a payment finishes it and pays once', async ({ page }) => {
  await receive(page);
  await press(page, 'Send with the passkey');
  await expect(page.getByText('Courier opened')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('outcome')).toContainText('received 5');
  await expect(page.getByTestId('at-wallet')).toContainText('20');
});

test('money an exchange cannot take comes back', async ({ page }) => {
  await receive(page);
  await page.getByRole('checkbox').check();
  await press(page, 'Send with the passkey');
  await expect(page.getByTestId('outcome')).toContainText('went back to your wallet', { timeout: 300_000 });
  await expect(page.getByTestId('at-wallet')).toContainText('25');
});

test('a server that is busy for a moment is asked again', async ({ page }) => {
  let refused = 0;
  await page.route('https://soroban-testnet.stellar.org/**', async (route) => {
    const { id, method } = route.request().postDataJSON() ?? {};
    if (method !== 'simulateTransaction' || refused === 2) return route.fallback();
    refused += 1;
    const error = { code: -32004, message: 'preflight queue full; retry later' };
    await route.fulfill({ json: { jsonrpc: '2.0', id, error }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/app');
  await press(page, 'Create one with a passkey');
  await expect(page.getByRole('button', { name: 'Open the address' })).toBeVisible();
  expect(refused).toBe(2);
});

test('checks any address and says what is wrong with a bad one', async ({ page }) => {
  await page.goto(`/a/${demo.address}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sound on testnet');
  await expect(page.getByText('Holds', { exact: true })).toHaveCount(12);

  await press(page, 'Renew too early');
  await expect(page.getByRole('status')).toContainText('tx_too_early');

  await page.goto('/a/GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not a Mortmain address');

  await page.goto('/a/nonsense');
  await expect(page.getByRole('alert')).toContainText('not a deposit address');
  await page.getByLabel('Deposit address').fill(demo.wallet);
  await press(page, 'Check it');
  await expect(page.getByRole('alert').last()).toContainText('That is a wallet');
});

test('the address with real money passes its audit, and the page does not pretend it can pay', async ({ page }) => {
  await page.goto(`/a/${mainnet.address}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sound on mainnet');
  await expect(page.getByText('Holds', { exact: true })).toHaveCount(12);
  await expect(page.getByText(`npx mortmain sweep ${mainnet.address} --network mainnet`)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Deliver/ })).toHaveCount(0);
});

test('a payment nobody can sign for is explained, not hidden', async ({ page }) => {
  await page.goto('/app');
  await page.getByLabel(/^Or paste the address/).fill(demo.address);
  await press(page, 'Use it');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create one with a passkey' })).toBeEnabled();
});

test('the road of renewals can be read with the keyboard', async ({ page }) => {
  await page.goto('/');
  const road = page.getByRole('slider', { name: 'Renewals of the address below' });
  await road.press('End');
  await expect(road).toHaveAttribute('aria-valuetext', 'Renewal 455 opens around August 2126');
});

test('nothing is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/app', '/a', `/a/${demo.address}`, `/a/${mainnet.address}`, '/nowhere']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Checking…');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
});
