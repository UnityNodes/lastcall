import { spawn } from 'node:child_process';
import { gasFeeFor, gasPriceOf, isRpcFailure, remoteOrder } from './lib.mjs';

const GAS_PRICE_EVERY_MS = 600_000;
const PREFER_FIRST_AFTER_MS = 300_000;

export function createGno({ gnokey, home, pass, key, remote, remotes, chainId, pkgpath }) {
  const list = remotes?.length ? remotes : [remote];
  let current = 0, switchedAt = 0;
  const viaRemotes = async (fn) => {
    let lastErr, failed = false;
    for (const i of remoteOrder(list.length, current, switchedAt, Date.now(), PREFER_FIRST_AFTER_MS)) {
      try {
        const value = await fn(list[i]);
        if (i !== current) console.log(new Date().toISOString(), `rpc: now using ${list[i]}`);
        if (i !== current || failed) { current = i; switchedAt = Date.now(); }
        return value;
      } catch (e) {
        if (!isRpcFailure(e.message)) throw e;
        lastErr = e;
        failed = true;
      }
    }
    throw lastErr;
  };
  let price = { gas: 1000, ugnot: 1 }, priceAt = 0;
  const gasPrice = async () => {
    if (Date.now() - priceAt < GAS_PRICE_EVERY_MS) return price;
    priceAt = Date.now();
    price = gasPriceOf(await abci('auth/gasprice', '').catch(() => '')) ?? price;
    return price;
  };
  const maketx = async (funcName, callArgs, gasWanted) => {
    const gp = await gasPrice();
    return viaRemotes((remote) => send(remote, funcName, callArgs, gasWanted, gp));
  };
  const send = (remote, funcName, callArgs, gasWanted, gp) =>
    new Promise((resolve, reject) => {
      const args = ['maketx', 'call', '-insecure-password-stdin', '-pkgpath', pkgpath, '-func', funcName];
      for (const a of callArgs) args.push('-args', String(a));
      args.push('-gas-fee', gasFeeFor(gasWanted, gp), '-gas-wanted', String(gasWanted), '-broadcast',
        '-chainid', chainId, '-remote', remote, '-home', home, key);
      const p = spawn(gnokey, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (out += d));
      p.on('error', reject);
      p.on('close', (code) => {
        if (code === 0 && !/--= Error =--/.test(out)) return resolve(out);
        const reason = (out.match(/desk: [^\n"]+|pool: [^\n"]+/) || out.match(/Data:\s*(.+)/) || [])[0];
        reject(new Error((reason || out.trim().split('\n').pop() || `exit ${code}`).slice(0, 200)));
      });
      p.stdin.on('error', () => {});
      p.stdin.end(pass + '\n');
    });

  const abci = (path, text) => viaRemotes((remote) => abciAt(remote, path, text));
  const abciAt = async (remote, path, text) => {
    const data = Buffer.from(text).toString('base64');
    const body = { jsonrpc: '2.0', id: '1', method: 'abci_query', params: { path, data, height: '0', prove: false } };
    const r = await fetch(remote, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const j = await r.json();
    const rb = j?.result?.response?.ResponseBase;
    if (!rb) throw new Error('rpc: no response');
    if (rb.Error) throw new Error(rb.Log || 'query error');
    return rb.Data ? Buffer.from(rb.Data, 'base64').toString('utf8') : '';
  };

  const qeval = (expr) => abci('vm/qeval', `${pkgpath}.${expr}`);

  const requestFaucet = async (faucetUrl, address) => {
    const r = await fetch(faucetUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address, chain_id: chainId }), signal: AbortSignal.timeout(15_000) });
    return `faucet ${r.status}: ${(await r.text()).trim().slice(0, 160)}`;
  };

  return { maketx, abci, qeval, requestFaucet };
}
