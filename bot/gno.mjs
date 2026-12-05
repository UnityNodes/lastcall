import { spawn } from 'node:child_process';
import { gasFeeFor } from './lib.mjs';

export function createGno({ gnokey, home, pass, key, remote, chainId, pkgpath }) {
  const maketx = (funcName, callArgs, gasWanted) =>
    new Promise((resolve, reject) => {
      const args = ['maketx', 'call', '-insecure-password-stdin', '-pkgpath', pkgpath, '-func', funcName];
      for (const a of callArgs) args.push('-args', String(a));
      args.push('-gas-fee', gasFeeFor(gasWanted), '-gas-wanted', String(gasWanted), '-broadcast',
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
      p.stdin.end(pass + '\n');
    });

  const abci = async (path, text) => {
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
