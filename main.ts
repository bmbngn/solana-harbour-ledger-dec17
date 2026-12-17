// HARBOUR LEDGER — a low-impact basket with a two-step sleeve, for the
// solana-bars-1h replay (10,000 USDC, seven hourly symbols, no shorts or
// leverage, fills at the next bar's open with 10 bps fee + 5 bps slippage
// + constant-product pool impact, 25% max weight per symbol).
//
// Why this shape, from the dev window's own statistics:
//   - The seven symbols are one trade in seven wrappers: hourly-return
//     correlation with SOL runs 0.71-1.00 and autocorrelation is ~0, so
//     trend gates, stops and rotation between them only pay fees. What
//     actually differs per symbol is beta (WETH ~0.73, SOL/JITOSOL ~1.0,
//     memecoins 1.2-1.4) and pool impact (a 1/7 slice costs ~1.5 bps in
//     SOL, ~4-10 bps in the shallow pools). The core therefore tilts
//     toward the deep, low-beta names and away from the shallow,
//     high-beta ones instead of mirroring buy-and-hold's equal weight.
//   - The sleeve is the convexity: cash held back and deployed in two
//     steps either into the basket after a dip (buying the same basket
//     cheaper than buy-and-hold did) or into the two strongest symbols
//     when the market is rising (owning more beta than buy-and-hold
//     while it pays). A purely defensive bot beats buy-and-hold in a
//     bear window and hands it back in a bull one; the sleeve is what
//     keeps this design honest in both regimes.
//   - A wide-band rebalance trims whatever drifted far above its target
//     weight back into whatever lagged, harvesting a little of the
//     cross-sectional wiggle without paying fees on noise.
//   - A far-away drawdown guard exists only to protect the 25%
//     max-drawdown guardrail in a crash; it is not a stop-loss strategy.
//
// Deterministic: no clock, no environment, no randomness. The same bars
// always produce the same orders, byte for byte.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

/** Core/sleeve target weights in bps. Deep + low-beta first. */
const WEIGHT_BPS: Record<string, number> = {
  SOL: 1900,
  WETH: 1800,
  JITOSOL: 1500,
  RAY: 1200,
  FARTCOIN: 1200,
  WIF: 1200,
  POPCAT: 1200,
};
/** Share of starting cash deployed into the core on the first bar. */
const CORE_BPS = 8500;
/** Bars (from the first tradable bar) at which sleeve tranches deploy. */
const SLEEVE_BARS = [12, 30];
/** Index move since bar 0 that counts as a dip worth buying. */
const DIP_INDEX = -0.02;
/** Index move since bar 0 that counts as strength worth chasing. */
const STRENGTH_INDEX = 0.01;
/** Lookback (bars) for ranking sleeve strength. */
const STRENGTH_LOOKBACK = 12;
/** Rebalance check cadence and drift band (share of equity). */
const REBALANCE_EVERY = 12;
const REBALANCE_BAND = 0.005;
/** Drawdown from peak equity at which the crash guard halves exposure. */
const GUARD_DRAWDOWN = 0.19;
/** Wide enough that an hourly gap never rejects an intended order. */
const MAX_SLIPPAGE_BPS = 2000;
/** Skip dust orders (harness minimum is 1 USDC). */
const MIN_ORDER_UNITS = 2_000_000n;

const closes = new Map<string, number[]>();
const firstClose = new Map<string, number>();
let peakEquity = 0n;
let guardFired = false;

function recordCloses(state: { hello: { symbols: { symbol: string }[] };
  close: (s: string) => bigint | null }): void {
  for (const { symbol } of state.hello.symbols) {
    const c = state.close(symbol);
    if (c === null) continue;
    const v = Number(c);
    if (!firstClose.has(symbol)) firstClose.set(symbol, v);
    const arr = closes.get(symbol) ?? [];
    arr.push(v / (firstClose.get(symbol) as number));
    closes.set(symbol, arr);
  }
}

/** Equal-weight index return since the first recorded close. */
function indexReturn(symbols: string[]): number {
  let sum = 0; let n = 0;
  for (const s of symbols) {
    const arr = closes.get(s);
    if (arr && arr.length > 0) { sum += arr[arr.length - 1] - 1; n += 1; }
  }
  return n === 0 ? 0 : sum / n;
}

function basketOrders(
  state: { cash: bigint; weightRoom: (s: string) => bigint },
  symbols: string[],
  budget: bigint,
): OrderInput[] {
  const orders: OrderInput[] = [];
  let left = budget < state.cash ? budget : state.cash;
  for (const s of symbols) {
    if (left < MIN_ORDER_UNITS) break;
    const want = (budget * BigInt(WEIGHT_BPS[s] ?? 0)) / 10_000n;
    const room = state.weightRoom(s);
    let amount = want < room ? want : room;
    if (amount > left) amount = left;
    if (amount < MIN_ORDER_UNITS) continue;
    orders.push({ side: 'buy', symbol: s, notional_quote_units: amount,
      max_slippage_bps: MAX_SLIPPAGE_BPS });
    left -= amount;
  }
  return orders;
}

function strengthOrders(
  state: { cash: bigint; weightRoom: (s: string) => bigint },
  symbols: string[],
  budget: bigint,
): OrderInput[] {
  const ranked = [...symbols].sort((a, b) => {
    const ra = trailingReturn(a); const rb = trailingReturn(b);
    return rb - ra || (a < b ? -1 : 1);
  });
  const orders: OrderInput[] = [];
  let left = budget < state.cash ? budget : state.cash;
  for (const s of ranked.slice(0, 2)) {
    if (left < MIN_ORDER_UNITS) break;
    const share = s === ranked[0] ? budget / 2n : left;
    const room = state.weightRoom(s);
    let amount = share < room ? share : room;
    if (amount > left) amount = left;
    if (amount < MIN_ORDER_UNITS) continue;
    orders.push({ side: 'buy', symbol: s, notional_quote_units: amount,
      max_slippage_bps: MAX_SLIPPAGE_BPS });
    left -= amount;
  }
  // Whatever the weight cap refused goes into the basket instead of
  // sitting in cash: undeployed sleeve is pure drag in a rising market.
  if (left >= MIN_ORDER_UNITS) {
    const spent = budget - left;
    const rest = basketOrders(
      { cash: left, weightRoom: state.weightRoom }, symbols, left);
    void spent;
    orders.push(...rest);
  }
  return orders;
}

function trailingReturn(symbol: string): number {
  const arr = closes.get(symbol);
  if (!arr || arr.length < 2) return 0;
  const back = Math.min(STRENGTH_LOOKBACK, arr.length - 1);
  return arr[arr.length - 1] / arr[arr.length - 1 - back] - 1;
}

interface FullState {
  seq: number;
  warmupBars: number;
  warmingUp: boolean;
  cash: bigint;
  equity: bigint;
  hello: { symbols: { symbol: string }[] };
  positions: Map<string, { qty: bigint; cost: bigint }>;
  close: (s: string) => bigint | null;
  value: (s: string, qty: bigint) => bigint;
  weightRoom: (s: string) => bigint;
}

/**
 * Wide-band rebalance toward target weights of the invested part.
 * Sells are decided first in the reply; their proceeds cannot fund buys
 * in the same reply, so buys are clipped to cash already on hand and any
 * remainder simply waits for the next check.
 */
function rebalanceOrders(state: FullState, symbols: string[]): OrderInput[] {
  const invested = state.equity - state.cash;
  if (invested <= state.equity / 2n) return [];
  const band = BigInt(Math.floor(REBALANCE_BAND * 1e6)) * state.equity / 1_000_000n;
  const orders: OrderInput[] = [];
  for (const s of symbols) {
    const held = state.positions.get(s);
    if (!held || held.qty === 0n) continue;
    const cur = state.value(s, held.qty);
    const target = (invested * BigInt(WEIGHT_BPS[s] ?? 0)) / 10_000n;
    if (cur - target > band && cur > 0n) {
      const qty = (held.qty * (cur - target)) / cur;
      if (qty > 0n) {
        orders.push({ side: 'sell', symbol: s, qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
  }
  let left = state.cash;
  for (const s of symbols) {
    if (left < MIN_ORDER_UNITS) break;
    const held = state.positions.get(s);
    const cur = held ? state.value(s, held.qty) : 0n;
    const target = (invested * BigInt(WEIGHT_BPS[s] ?? 0)) / 10_000n;
    if (target - cur > band) {
      const room = state.weightRoom(s);
      let amount = target - cur;
      if (amount > room) amount = room;
      if (amount > left) amount = left;
      if (amount < MIN_ORDER_UNITS) continue;
      orders.push({ side: 'buy', symbol: s, notional_quote_units: amount,
        max_slippage_bps: MAX_SLIPPAGE_BPS });
      left -= amount;
    }
  }
  return orders;
}

/**
 * Crash guard: once, if equity is GUARD_DRAWDOWN below its peak, sell
 * 60% of every position. This exists so a -30% weekend cannot breach
 * the 25% drawdown guardrail; at ordinary drawdowns it never fires and
 * the basket is left alone (stops tested as pure fee drag on this data).
 */
function guardOrders(state: FullState, symbols: string[]): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const s of symbols) {
    const held = state.positions.get(s);
    if (!held || held.qty === 0n) continue;
    const qty = (held.qty * 60n) / 100n;
    if (qty > 0n) {
      orders.push({ side: 'sell', symbol: s, qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
  }
  return orders;
}

await runBars({
  onBatch(state) {
    const st = state as unknown as FullState;
    const symbols = st.hello.symbols.map((s) => s.symbol)
      .filter((s) => (WEIGHT_BPS[s] ?? 0) > 0);
    recordCloses(st);
    if (st.equity > peakEquity) peakEquity = st.equity;
    if (st.warmingUp) return [];
    const bar = st.seq - st.warmupBars;

    if (!guardFired && peakEquity > 0n && bar > 0 &&
        st.equity * 10_000n < peakEquity * BigInt(Math.floor((1 - GUARD_DRAWDOWN) * 10_000))) {
      guardFired = true;
      return guardOrders(st, symbols);
    }

    if (bar === 0) {
      const budget = (st.cash * BigInt(CORE_BPS)) / 10_000n;
      return basketOrders(st, symbols, budget);
    }

    const sleeveIdx = SLEEVE_BARS.indexOf(bar);
    if (sleeveIdx >= 0 && st.cash >= MIN_ORDER_UNITS) {
      const tranchesLeft = SLEEVE_BARS.length - sleeveIdx;
      const budget = st.cash / BigInt(tranchesLeft);
      const idx = indexReturn(symbols);
      if (idx >= STRENGTH_INDEX) return strengthOrders(st, symbols, budget);
      // Dip (idx <= DIP_INDEX) and flat tape both buy the basket: in a
      // dip it is cheaper than buy-and-hold's entry, and in flat tape
      // holding cash only guarantees lagging a rising finish.
      void DIP_INDEX;
      return basketOrders(st, symbols, budget);
    }

    if (bar > 0 && bar % REBALANCE_EVERY === 0) {
      return rebalanceOrders(st, symbols);
    }
    return [];
  },
});
