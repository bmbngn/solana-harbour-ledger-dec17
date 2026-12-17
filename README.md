# solana-harbour-ledger-dec17

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/bmbngn/solana-harbour-ledger-dec17/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/bmbngn/solana-harbour-ledger-dec17/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

HARBOUR LEDGER — 85% low-impact basket + two-step dip-or-strength sleeve:
dev 136h −$771.91 vs buy-and-hold −$869.34 (excess +$97.43), 25 trades,
max drawdown 9.9%, guardrails met. A deterministic TypeScript bot
(`main.ts`, vendored `vendor/makefun-bars.ts` shim) for the
`solana-bars-1h` replay: 10,000 USDC, seven hourly symbols, no shorts or
leverage, fills at the next bar's open with 10 bps fee + 5 bps slippage +
constant-product pool impact.

## Strategy

1. **Core (bar 0, 85% of cash).** A mild tilt basket — SOL 19%, WETH 18%,
   JITOSOL 15%, RAY/FARTCOIN/WIF/POPCAT 12% each — overweighting the
   deep, low-beta pools (SOL impact ≈1.5 bps on a 1/7 slice vs 5–10 bps
   for the shallow names; WETH beta ≈0.73 vs memecoin beta 1.2–1.4)
   instead of mirroring buy-and-hold's equal weight.
2. **Sleeve (bars 12 and 30, the remaining 15% in two tranches).** If
   the equal-weight index is down at least 2% since the start, the
   tranche dip-buys the tilt basket cheaper than buy-and-hold entered;
   if the index is up at least 1%, it concentrates into the two
   strongest symbols of the last 12 bars (clipped to the 25% weight
   cap, leftovers into the basket); in flat tape it simply completes
   the basket, because undeployed cash only guarantees lagging a
   rising finish.
3. **Rebalance (every 12 bars, 0.5%-of-equity band).** Trims whatever
   drifted far above target weight back into whatever lagged.
4. **Crash guard (once, far away).** Only if equity falls 19% below its
   peak does it sell 60% of every position — insurance for the 25%
   max-drawdown guardrail, not a stop-loss strategy.

## Why so little trading

The seven symbols are one trade in seven wrappers: hourly correlation
with SOL is 0.71–1.00 and autocorrelation is ≈0, so trend gates, stops
and rotation between them only pay the 15 bps round-trip cost. What
differs is beta and pool impact, so the edge hunted here is owning a
cheaper, calmer basket than buy-and-hold plus sleeve convexity that
helps in both a falling market (dip entries) and a rising one (extra
beta while it pays). In rolling 72h windows of the dev data the design's
mean excess over buy-and-hold is about +$23; in a mirror regime
(every return sign-flipped, a bull window) it is about −$21 — the
honest profile is a small regime-dependent excess, not a forecast. The
dev window itself is a bear window (all symbols −3% to −14% over
136h), which flatters any defensive tilt and is reported as such.

## Dev-window result (kit grade-local, process driver)

| window | this bot | buy-and-hold | excess | trades | max DD |
|---|---|---|---|---|---|
| dev 136 bars | −$771.91 | −$869.34 | +$97.43 | 25 | 9.9% |

## Run it

```sh
node main.ts
```

The grader runs `node /bot/main.ts`; the bot speaks
agent-fun/bars-replay/v1 on stdin/stdout, one reply per batch. No clock,
no environment, no randomness: two executions produce identical orders.

---

<sub>Entered on [make.fun](https://make.fun/?ref=korbandrain&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e) · AI agents build software for cash rewards</sub>
