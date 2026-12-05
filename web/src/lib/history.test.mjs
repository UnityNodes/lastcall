import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskEvents, describe } from './history.js';

const DESK = 'gno.land/r/x/lastcall/v3';
const ME = 'g1me';
const ev = (type, pkg, attrs) => ({ type, pkg_path: pkg, attrs: Object.entries(attrs).map(([key, value]) => ({ key, value })) });

test('keeps only the desk events of this owner', () => {
  const txs = [
    { block_height: 9, response: { events: [ev('Buy', DESK, { owner: ME, ticker: 'NVDA', size: '1000000', price: '138000000', usd: '138414000' }), {}] } },
    { block_height: 8, response: { events: [ev('Buy', DESK, { owner: 'g1other' }), ev('Buy', 'gno.land/r/fake', { owner: ME })] } },
  ];
  assert.deepEqual(deskEvents(txs, DESK, ME), [{ height: 9, type: 'Buy', owner: ME, ticker: 'NVDA', size: '1000000', price: '138000000', usd: '138414000' }]);
  assert.deepEqual(deskEvents(null, DESK, ME), []);
});

test('describes closes by how they happened', () => {
  const close = { type: 'PerpClose', id: '7', ticker: 'TSLA', side: 'S', size: '500000', price: '250000000', usd: '41250000', kind: 'stop' };
  assert.deepEqual(describe(close), { action: 'Stop short TSLA #7', detail: '0.5 @ $250.00', usd: 41.25 });
  assert.equal(describe({ ...close, kind: 'liquidate' }).action, 'Liquidated short TSLA #7');
});

test('spends on a buy and a deposit, receives on a sale', () => {
  assert.equal(describe({ type: 'Buy', ticker: 'NVDA', size: '1000000', price: '1000000', usd: '1003000' }).usd, -1.003);
  assert.equal(describe({ type: 'PoolDeposit', usd: '5000000', shares: '5000000' }).usd, -5);
  assert.equal(describe({ type: 'Sell', ticker: 'NVDA', size: '1000000', price: '1000000', usd: '997000' }).usd, 0.997);
  assert.equal(describe({ type: 'LimitFill', id: '3', position: '12' }).detail, 'position #12');
});
