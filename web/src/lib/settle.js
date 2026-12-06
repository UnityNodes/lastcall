import { orderStatus, refundReason } from './chain.js';

export function watchRefunds(report) {
  let seen = new Map();
  let owner = null;
  return async (addr, orders) => {
    const now = new Map(orders.map((o) => [o.id, o]));
    const gone = addr === owner ? [...seen.values()].filter((o) => !now.has(o.id)) : [];
    owner = addr;
    seen = now;
    for (const o of gone) {
      const why = refundReason(await orderStatus(o.id).catch(() => ''));
      if (why) report(o, why);
    }
  };
}
