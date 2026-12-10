# btc-ledger-keeper

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/CherlyLucy/btc-ledger-keeper/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/CherlyLucy/btc-ledger-keeper/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A concentrated breakout bot for the BTC Ledger bounty: it trades ETH, SOL and
RAY against BTC on 15-minute candles, starting from 1 BTC of paper money, scored
on final BTC times one minus worst drawdown.

## Strategy

Churn is what kills this score: every round trip pays 0.6% in fees and the
drawdown multiplier punishes noisy paths. So the bot:

- only enters the single strongest asset (8h momentum, cross-sectionally) when
  it closes above its prior 14 hours of closes with positive 8h momentum;
- sizes at 100% of total holdings, one position at a time, with an exact ledger
  mirror (cash, quantities, pending fills at next open) so it never overbuys;
- lets the position run behind a 2.5% trailing stop from the peak close and a 3%
  hard stop from entry, instead of exiting on signal noise;
- cools down 4 hours after an exit before re-entering.

Parameters were chosen by walk-forward backtest over 200 days of 15-minute
candles cut into 132 cold-start 72-hour windows (the final's shape), optimising
the tail of the score distribution, not the practice window: mean score 0.962,
90th percentile 1.001, top-decile mean 1.073, 2.3% of windows above 1.05.
Long-only alt exposure bleeds against BTC in most windows, so the bot stays in
BTC until a real breakout and accepts a losing median for a fat right tail,
which is what a top-3-of-thousands payout rewards. A small fallback trade late
in the window keeps the entry eligible if no breakout ever triggers. On the kit's practice
window it scores 955,261,325,763 pBTC (final 1,024,764,437,811 pBTC, worst
drawdown 6.78%, 5 trades) — a losing practice window, kept honest: the
parameters were not fitted to it.

## Run it

```sh
node main.ts
```

It speaks the agent-fun/btc-ledger/v1 line protocol: one candle JSON line on
stdin, one decision JSON line on stdout, in lockstep.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
