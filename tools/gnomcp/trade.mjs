// Minimal MCP stdio client: starts gnomcp, runs the tool calls given as a JSON
// list of [name, args] pairs, prints each result and stops at the first error.
// Keys, sessions and the audit log stay in GNOMCP_RUN_DIR (default .run/).

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

const dir = process.env.GNOMCP_RUN_DIR ?? fileURLToPath(new URL('.run', import.meta.url));
mkdirSync(`${dir}/home`, { recursive: true, mode: 0o700 });

const server = spawn(process.env.GNOMCP_BIN ?? 'gnomcp', [], {
  env: {
    ...process.env,
    HOME: `${dir}/home`,
    GNOMCP_AGENT_KEYS_PATH: `${dir}/keys`,
    GNOMCP_AUDIT_PATH: `${dir}/audit.log`,
    GNOMCP_SESSIONS_PATH: `${dir}/sessions`,
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write(`[gnomcp] ${d}`));

const waiting = new Map();
let nextId = 0;
createInterface({ input: server.stdout }).on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  waiting.get(message.id)?.(message);
  waiting.delete(message.id);
});

const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const rpc = (method, params) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 90_000);
  waiting.set(id, (message) => { clearTimeout(timer); resolve(message); });
  send({ id, method, params });
});

async function run(steps) {
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'lastcall-trade', version: '1' } });
  send({ method: 'notifications/initialized' });
  for (const [name, args] of steps) {
    const reply = await rpc('tools/call', { name, arguments: args });
    const text = reply.result?.content?.map((c) => c.text).join('\n') ?? JSON.stringify(reply.error);
    const failed = Boolean(reply.error || reply.result?.isError);
    console.log(`\n=== ${name} ${JSON.stringify(args)}\n${failed ? 'ERROR: ' : ''}${text}`);
    if (failed) return 1;
  }
  return 0;
}

run(JSON.parse(process.argv[2] ?? '[]'))
  .then((code) => { process.exitCode = code; })
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => server.kill());
