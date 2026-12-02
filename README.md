# Stocks Race Momentum Bot

[![Make the best stocks race bot](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Rank](https://make.fun/badge/stocks-race-24h-20261202-0400/qingwaUU/stocks-race-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Reward](https://make.fun/badge/stocks-race-24h-20261202-0400/qingwaUU/stocks-race-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

Deterministic paper-trading bot for the make.fun Stocks Race 24h competition. It trades NVDAX, QQQX, SPYX and TSLAX on 1-minute on-chain prices with 1,000 USDC of paper money. It buys a symbol whose trailing 10-bar return is strong, sizes the buy by how wide its recent range is, and exits on a trailing give-back, a hard stop, a maximum holding period, or the end of the window.

## Strategy

- Entry: the close must be at least 5 bps above the close 10 bars ago, after a cooldown following an exit: 5 bars after a profit-take or a stop-out, 3 bars after any other exit. A win means the move is spent and a loss means chop or a reversal, and the next few bars are where re-entries lose money. Signals are ranked by strength; the strongest get filled first.
- Sizing: conviction is `(range / 96 bps) ^ 3`, capped at 1, times a 45% of equity position limit, and capped again by the latest pool depth so the order's own price impact stays inside its slippage budget.
- Exits: a trailing rule (once the peak gain reaches 140 bps, exit after giving back 15 bps), a 65 bps hard stop, a 55-bar maximum hold, and a flatten in the last minutes. A 14% equity drawdown halts all new entries.
- Long only, no leverage, no network, no wall clock, no files outside the repository. Two runs on the same data produce the same orders.

## Run

Run with Node.js 22.18+ using `node main.ts`. The entry consumes the kit's `hello`, `batch` and `done` messages on stdin and emits one JSON reply for each batch on stdout. The TypeScript shim under `vendor/` is the unmodified competition SDK.

From the supplied kit directory, grade the entry with `node cli/makefun.mjs grade-local --kit . --bot PATH_TO_ENTRY --driver process`.

## Dev window results (official grade-local, process driver)

- Net PnL +12.07 USDC on the 24-hour dev window (102 trades, 0.41% max drawdown, 0 rejected orders); at doubled fees +7.92 USDC. The round-2 change (asymmetric 5-bar cooldowns, entry 12 -> 5 bps) kept the slice pass rate at 15/41 and raised dev PnL from +8.96.
- Rolling 240-minute slices: 15 of 41 pass both bars (net PnL above 0 and at least 20 trades), up from 8 of 41 for the unoptimized version at the same entry logic. Worst slice -0.91 USDC.
- The full window's PnL comes almost entirely from NVDAX momentum; the other symbols add little and are kept only for diversification.
