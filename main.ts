import { runBars } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Sym = (typeof SYMBOLS)[number];

const TRANCHE = 75_000_000n; // $75 in quote units (micro-USDC)
const BUDGET = 300_000_000n; // $300 per symbol
const TIERS = [20, 40, 70, 110]; // bps below the rolling high
const H = 60; // rolling-high window in bars
const TP1_BPS = 120;
const TP2_BPS = 220;
const STOP_BPS = 300;
const REARM_BPS = 10;
const MAX_SLIP = 500;

type Lot = { qty: bigint; entry: bigint; tp1: boolean; tp2: boolean };

// Per-symbol state kept across batches.
const closes: Record<Sym, bigint[]> = {
  NVDAX: [],
  QQQX: [],
  SPYX: [],
  TSLAX: [],
};
const lots: Record<Sym, Map<number, Lot>> = {
  NVDAX: new Map(),
  QQQX: new Map(),
  SPYX: new Map(),
  TSLAX: new Map(),
};
const armed: Record<Sym, boolean[]> = {
  NVDAX: [true, true, true, true],
  QQQX: [true, true, true, true],
  SPYX: [true, true, true, true],
  TSLAX: [true, true, true, true],
};
const cashB: Record<Sym, bigint> = {
  NVDAX: BUDGET,
  QQQX: BUDGET,
  SPYX: BUDGET,
  TSLAX: BUDGET,
};
const pendingBuy: Record<Sym, number | null> = {
  NVDAX: null,
  QQQX: null,
  SPYX: null,
  TSLAX: null,
};

function valueQuoteUnits(qty: bigint, price: bigint): bigint {
  // qty at qty_scale 8, price at price_scale 7 -> quote units (micro-USDC).
  return (qty * price * 1_000_000n) / 10n ** 15n;
}

function parseClientId(clientId: string): { kind: string; sym: Sym; tier: number } | null {
  const parts = clientId.split('-');
  if (parts.length < 3) return null;
  const kind = parts[0];
  const sym = parts[1] as Sym;
  if (!SYMBOLS.includes(sym)) return null;
  const tier = Number(parts[2]);
  if (!Number.isInteger(tier) || tier < 0 || tier > 3) return null;
  return { kind, sym, tier };
}

await runBars({
  onBatch(state, batch) {
    // 1. Fold fills FIRST.
    for (const fill of batch.fills ?? []) {
      const parsed = parseClientId(fill.client_id);
      if (!parsed) continue;
      const { kind, sym, tier } = parsed;
      if (fill.status === 'filled') {
        if (kind === 'b') {
          cashB[sym] -= BigInt(fill.notional_quote_units);
          lots[sym].set(tier, {
            qty: BigInt(fill.qty),
            entry: BigInt(fill.price),
            tp1: false,
            tp2: false,
          });
          pendingBuy[sym] = null;
        } else if (kind === 'x') {
          const gross = valueQuoteUnits(BigInt(fill.qty), BigInt(fill.price));
          const proceeds = (gross * 9990n) / 10000n;
          cashB[sym] += proceeds;
          const lot = lots[sym].get(tier);
          if (lot) {
            lot.qty -= BigInt(fill.qty);
            if (lot.qty <= 0n) {
              lots[sym].delete(tier);
              armed[sym][tier] = true;
            }
          }
        }
      } else if (fill.status === 'rejected') {
        // A rejected buy leaves pendingBuy set; clear it so the tier can retry.
        if (kind === 'b') pendingBuy[sym] = null;
      }
    }

    // 2. Record bars; no orders during warm-up.
    for (const bar of batch.bars ?? []) {
      const sym = bar.symbol as Sym;
      if (!SYMBOLS.includes(sym)) continue;
      closes[sym].push(BigInt(bar.c));
    }
    if (state.warmingUp) return [];

    const exits: Array<Record<string, unknown>> = [];
    const entries: Array<Record<string, unknown>> = [];

    for (const sym of SYMBOLS) {
      // 3. Need at least H+1 closes before acting on this symbol.
      if (closes[sym].length < H + 1) continue;

      // 4. Rolling high over the last H closes, including the current bar.
      const close = closes[sym][closes[sym].length - 1];
      let hi = 0n;
      for (let i = closes[sym].length - H; i < closes[sym].length; i++) {
        if (closes[sym][i] > hi) hi = closes[sym][i];
      }

      // 5. Exits FIRST, tiers 0..3.
      for (let tier = 0; tier < 4; tier++) {
        const lot = lots[sym].get(tier);
        if (!lot) continue;
        const stopPrice = (lot.entry * (10000n - BigInt(STOP_BPS))) / 10000n;
        const tp1Price = (lot.entry * (10000n + BigInt(TP1_BPS))) / 10000n;
        const tp2Price = (lot.entry * (10000n + BigInt(TP2_BPS))) / 10000n;
        if (close <= stopPrice) {
          exits.push({
            side: 'sell',
            symbol: sym,
            qty: lot.qty,
            max_slippage_bps: MAX_SLIP,
            client_id: `x-${sym}-${tier}-s`,
          });
        } else if (!lot.tp1 && close >= tp1Price) {
          const q = lot.qty / 3n;
          if (q > 0n) {
            exits.push({
              side: 'sell',
              symbol: sym,
              qty: q > lot.qty ? lot.qty : q,
              max_slippage_bps: MAX_SLIP,
              client_id: `x-${sym}-${tier}-1`,
            });
            lot.tp1 = true;
          }
        } else if (lot.tp1 && !lot.tp2 && close >= tp2Price) {
          const q = lot.qty / 2n;
          if (q > 0n) {
            exits.push({
              side: 'sell',
              symbol: sym,
              qty: q > lot.qty ? lot.qty : q,
              max_slippage_bps: MAX_SLIP,
              client_id: `x-${sym}-${tier}-2`,
            });
            lot.tp2 = true;
          }
        }
      }

      // 6. Entries: at most one buy in flight per symbol, one buy per batch.
      if (pendingBuy[sym] === null && cashB[sym] >= TRANCHE && state.cash >= TRANCHE) {
        for (let tier = 0; tier < 4; tier++) {
          if (!armed[sym][tier]) continue;
          const trigger = (hi * (10000n - BigInt(TIERS[tier]))) / 10000n;
          if (close <= trigger) {
            armed[sym][tier] = false;
            pendingBuy[sym] = tier;
            entries.push({
              side: 'buy',
              symbol: sym,
              notional_quote_units: TRANCHE,
              max_slippage_bps: MAX_SLIP,
              client_id: `b-${sym}-${tier}`,
            });
            break;
          }
        }
      }

      // 7. Re-arm tiers with no lot held once the close recovers to trigger + 10bps.
      for (let tier = 0; tier < 4; tier++) {
        if (lots[sym].has(tier)) continue;
        const rearmPrice =
          ((hi * (10000n - BigInt(TIERS[tier]))) / 10000n) * (10000n + BigInt(REARM_BPS)) / 10000n;
        if (close >= rearmPrice) armed[sym][tier] = true;
      }
    }

    // 8. Exits first, then entries, at most 16 orders.
    return [...exits, ...entries].slice(0, 16);
  },
});
