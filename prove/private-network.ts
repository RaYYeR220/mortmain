import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Networks } from '@stellar/stellar-sdk';
import { Client, WASM_HASH, type Network } from 'mortmain-sdk';

/** Stellar's own image for a network of one: core, RPC, Horizon and friendbot. */
const IMAGE = 'stellar/quickstart@sha256:f71acf58972277966ca954ae24c8cec4c028b1dd7e0ee2d588d50e099e6ae14c';
/** Where the image keeps the settings it starts a network with. */
const SETTINGS = '/opt/stellar-default/local/core/etc/config-settings/p30/testnet.json';

const run = promisify(execFile);
const docker = async (...args: string[]) => (await run('docker', args, { maxBuffer: 1 << 26 })).stdout.trim();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PrivateNetwork {
  /** Without a forwarder yet. */
  net: Network;
  /** What validators do by vote: changes the reserve per account entry, in stroops. */
  setBaseReserve: (stroops: bigint) => Promise<void>;
  stop: () => Promise<unknown>;
}

/** Starts a Stellar network in Docker with testnet's settings, except for these storage limits. */
export async function startNetwork(archival: { max_entry_ttl: number; min_persistent_ttl: number }): Promise<PrivateNetwork> {
  const id = await docker('create', '-p', '127.0.0.1::8000', IMAGE, '--local', '--limits', 'testnet', '--enable', 'core,rpc,horizon');
  const stop = () => docker('rm', '--force', '--volumes', id);
  try {
    const folder = await mkdtemp(join(tmpdir(), 'mortmain-'));
    const file = join(folder, 'settings.json');
    await docker('cp', `${id}:${SETTINGS}`, file);
    const settings: { updated_entry: { state_archival?: object }[] } = JSON.parse(await readFile(file, 'utf8'));
    Object.assign(settings.updated_entry.find((e) => e.state_archival)!.state_archival!, archival);
    await writeFile(file, JSON.stringify(settings));
    await docker('cp', file, `${id}:${SETTINGS}`);
    await rm(folder, { recursive: true });
    await docker('start', id);

    const url = `http://${(await docker('port', id, '8000')).split('\n')[0]}`;
    const net: Network = {
      name: 'private',
      passphrase: Networks.STANDALONE,
      rpcUrl: `${url}/rpc`,
      horizonUrl: url,
      friendbotUrl: `${url}/friendbot`,
      forwarder: '',
      wasmHash: WASM_HASH,
      usdcIssuer: '',
    };
    const client = new Client(net);
    // Friendbot comes last, after the settings were voted in.
    for (let tries = 0; !(await client.throwawayAccount().then(() => true, () => false)); tries++) {
      if (tries === 90) throw new Error(`The network did not start. See: docker logs ${id}`);
      await pause(2_000);
    }
    const setBaseReserve = async (stroops: bigint) => {
      const vote = `localhost:11626/upgrades?mode=set&upgradetime=1970-01-01T00:00:00Z&basereserve=${stroops}`;
      await docker('exec', id, 'curl', '--silent', '--fail', vote);
      while ((await client.latest()).baseReserve !== stroops) await pause(500);
    };
    return { net, setBaseReserve, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
