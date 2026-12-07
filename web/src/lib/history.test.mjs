import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskEvents, describe, perpOutcome } from './history.js';

const DESK = 'gno.land/r/x/lastcall/v7';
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
});

test('follows an order from placement to fill or refund', () => {
  const placed = { type: 'OrderPlace', id: '3', kind: 'market', ticker: 'NVDA', side: 'L', size: '2000000', price: '102000000', margin: '20000000' };
  assert.deepEqual(describe(placed), { action: 'Order #3: long NVDA', detail: '2 · next price, worst $102.00', usd: null });
  assert.equal(describe({ ...placed, type: 'OrderFill', fill: '100500000', position: '12' }).detail, 'at $100.50 · position #12');
  assert.equal(describe({ ...placed, type: 'OrderRefund', reason: 'price moved' }).detail, 'long NVDA · price moved');
  assert.equal(describe({ ...placed, kind: 'limit', type: 'OrderRefund', reason: 'cancel' }).action, 'Order #3 cancelled');
});

test('a cut at the close keeps its proceeds as margin', () => {
  const cut = { type: 'PerpClose', id: '7', ticker: 'TSLA', side: 'L', size: '4000000', price: '250000000', usd: '9000000', kind: 'delever' };
  assert.deepEqual(describe(cut), { action: 'Cut to 2× long TSLA #7', detail: '4 @ $250.00 · $9.00 kept as margin', usd: null });
  assert.equal(describe({ type: 'MarginAdd', id: '7', ticker: 'TSLA', side: 'L', usd: '50000000', margin: '150000000' }).usd, -50);
});

test('a cut that closed the whole position reads as paid out', () => {
  const full = { type: 'PerpClose', id: '7', ticker: 'TSLA', side: 'L', size: '4000000', price: '250000000', usd: '9000000', kind: 'cutclose' };
  assert.deepEqual(describe(full), { action: 'Cut and closed long TSLA #7', detail: '4 @ $250.00', usd: 9 });
});

test('an open shows the fee it paid', () => {
  const open = { type: 'PerpOpen', id: '5', ticker: 'NVDA', side: 'S', size: '500000', price: '180000000', margin: '45000000', fee: '90000' };
  assert.deepEqual(describe(open), { action: 'Open short NVDA #5', detail: '0.5 @ $180.00 · margin $45.00 · fee $0.09', usd: -45.09 });
});

test('a close request that lapsed says why', () => {
  const ev = { type: 'CloseExpire', id: '4', ticker: 'TSLA', side: 'L' };
  assert.deepEqual(describe(ev), { action: 'Close request expired #4', detail: 'TSLA long', usd: null });
  assert.deepEqual(describe({ ...ev, reason: 'missed the next price' }), { action: 'Close request lapsed #4', detail: 'TSLA long · not filled on the next price, ask again', usd: null });
  assert.equal(describe({ ...ev, reason: 'cut' }).action, 'Close request dropped #4');
});

test('a closed position reads as entry, exit and the result after both fees', () => {
  const events = [
    { type: 'PerpClose', id: '4', price: '139500000', usd: '100800000', kind: 'close' },
    { type: 'PerpOpen', id: '4', price: '138810000', margin: '100000000', fee: '277620' },
    { type: 'PerpOpen', id: '3', price: '1000000', margin: '1000000', fee: '0' },
  ];
  assert.deepEqual(perpOutcome(events, 4), { entry: 138.81, exit: 139.5, margin: 100, payout: 100.8, result: 100.8 - 100 - 0.27762 });
  assert.equal(perpOutcome(events, 3), null);
  assert.equal(perpOutcome([{ type: 'PerpClose', id: '5', price: '1', usd: '1' }], 5), null);
});
