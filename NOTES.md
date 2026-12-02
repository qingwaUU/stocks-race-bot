# Development and validation report (Muse round-2 optimized entry)

Paper-trading bot for the make.fun Stocks Race 24h competition
(`stocks-race-24h-20261202-0400`). It trades NVDAX, QQQX, SPYX and TSLAX
on 1-minute on-chain prices with 1,000 USDC of paper money. Long only, no
leverage, no network, no wall clock. This file describes what was built,
how it was tuned, and what the official tools measured. Round 1 (v1) is
in `../muse-opt/`; this round-2 entry is a clean rewrite of the same
strategy with one structural change (asymmetric cooldowns, below).

## Strategy

Momentum with volatility-scaled sizing. Each minute, for each symbol, the
bot looks at the close 10 bars ago: if the close is at least 5 bps above
it, and the cooldown since that symbol's last exit has passed, it buys.
The buy size is conviction times a 45% of equity position limit, where
conviction is `(10-bar range / 96 bps) ^ 3` capped at 1, and the spend is
capped again by the latest pool depth so the order's own price impact stays
inside its slippage budget. Exits: a trailing rule (once the peak gain
reaches 140 bps, exit after giving back 15 bps), a 65 bps hard stop, a
55-bar maximum hold, and a flatten in the last minutes. A 14% equity
drawdown halts all new entries. Signals are ranked by strength; the
strongest get filled first. TSLAX keeps its own entry/stop/hold
(12/65/55).

The round-2 change: the cooldown after an exit is asymmetric — 5 bars
after a profit-take exit and 5 bars after a stop-out, 3 bars after any
other exit (max-age, flatten). A win means the move is spent and a loss
means chop or a reversal, and in both cases the next few bars are where
re-entries lose money. The entry bar moved from 12 bps to 5 bps; the
lower bar adds two trades on the dev window and no longer binds, because
trade counts are set by position occupancy and cooldowns, not by the
entry threshold.

## Official dev window (grade-local, process driver)

| Metric | v1 | Round-2 (this entry) |
|---|---:|---:|
| Net PnL | +8.9615 USDC | **+12.0678 USDC** |
| Net PnL at doubled fees | +4.3562 USDC | **+7.9244 USDC** |
| 90% interval | -0.92 .. +18.85 | -0.63 .. +24.76 |
| Trades | 100 | 102 |
| Win rate | 22.0% | 25.5% |
| Max drawdown | 0.445% | 0.413% |
| Rejected orders | 0 | 0 |
| Guardrails | met | met |

Official grade-local on this file: action_log_sha256
`638393617be6c0f1c3e85eb9dfda7e2d21059c835228d6d8bc026bf53e17f865`,
result_sha256
`b8085572c7c38307cc877c30049109b8bf246fbc7f62560dac1075cf4bbaf407`,
L1 regrade reproduced byte for byte. Per symbol: NVDAX +12.407 (50
trades), QQQX -0.027 (16), SPYX -0.025 (6), TSLAX -0.287 (30).

## Rolling 240-minute slices (the honest metric)

Each slice restarts with 1,000 USDC and an empty book and is settled
independently. A slice double-passes when its net PnL is above 0 and it
made at least 20 trades. 41 slices, one starting every 30 minutes.

| Metric | v1 | Round-2 |
|---|---:|---:|
| Double-pass | 15/41 (36.6%) | 15/41 (36.6%) |
| Slices with >= 20 trades | 17 | 17 |
| Slices with PnL > 0 | 17 | 17 |
| Median slice PnL | -0.102 USDC | -0.103 USDC |
| Worst slice | -0.91 USDC | -0.91 USDC |
| Avg trades per slice | 17.3 | 17.6 |

The pass rate did not move: the same 15 slices pass. Two slices are
PnL-positive with too few trades (start 180: 16 trades, +6.71; start 240:
18 trades, +11.18) and two are trade-rich but negative (start 360: -0.50,
22 trades; start 690: -0.92, 22 trades). The other 22 slices are chop
with 6–18 trades and small losses.

## Why the pass rate is stuck at 15/41 (measured, not assumed)

A direct edge measurement on the dev data (10-bar return vs the next
non-overlapping 10-bar return): NVDAX correlation -0.037, TSLAX -0.104,
QQQX +0.143, SPYX +0.118. After a dip of 20 bps or more, the next 10-bar
return averages +3.9 bps (NVDAX, n=339) and +10.5 bps (TSLAX, n=58) —
both far below the ~42 bps a full-size round trip pays in fees, slippage
and impact. After a rise of 12 bps or more, the next return averages
+1.6 bps (NVDAX). The profit does not come from the average momentum
trade; it comes from the fat tail — the 9% of entries whose next move
exceeds 42 bps (best trips +6.47, +4.53, +2.56 USDC). QQQX and SPYX
10-bar ranges sit at 1–9 bps (median 4 and 1), so they can never clear
the round-trip cost; their trades exist only to carry slices over the
20-trade bar. The 22 chop slices have no burst and negative per-trade
expected value after costs, so no entry/exit rule inside this strategy
family converts them — every idea below was measured against that fact.

## What round 2 tried (each scored on the full window + all 41 slices)

Winners (kept): asymmetric cooldowns — coolWin 3 -> 5 alone raises dev
PnL 8.96 -> 11.71 at the same 15 passes; coolLoss 3 -> 5 adds a little
more (12.07, doubled fees 7.92). coolWin 4 gives 10.14; coolWin 6, 7 and
10 all collapse to 13 passes and 7.16 — 5 is a sharp peak. Entry 12 -> 5
adds two trades and +0.2 PnL on top of the cooldowns.

Dead ends (measured, all rejected): efficiency filter on entries
(0.35/0.45/0.55 — dev PnL goes negative, pass 2, because it delays
entries past the first-10-bars edge); fast re-entry after wins (coolWin
0/1 — dev PnL -4.30/-1.94, pass 6/7); mean-reversion dip buys in chop
(four parameter sets — dev PnL -3.28 to +4.87, pass 5–6; the dips keep
dipping); pyramiding into winners (rejected orders, pass 7–13);
size-by-trend halving, at any threshold (loses a pass and up to 1 USDC
of mid-slice PnL — it under-sizes exactly the early entries that make
money); burst-chaser fast re-entry after big wins (worst slice -6.04,
pass 13); dropping TSLAX (pass 4 — its trades carry slices over the
20-trade bar); raising the TSLAX entry bar (pass 10); tighter TSLAX stop
or shorter TSLA hold (pass 11–14); maxAge 65/80 (pass 12–13); earlier
trail activation (pass 14).

## Stress tests (official BarsEngine replay on this entry)

- Missing bars (one bar in 59 dropped per symbol, offset per symbol):
  net PnL +12.09 USDC, 104 trades, 1 rejection, max drawdown 0.41%.
- Flat market (every bar frozen at the first close): 0 trades, 0 PnL.
  The bot never trades without a move.
- Shock (all prices -18% over 15 minutes, then partial recovery):
  net PnL -91.89 USDC, 108 trades, max drawdown 12.35%. A shock of this
  size is outside the dev window's range; the stop and the drawdown halt
  limit the damage, but the bot cannot make money in a crash it cannot see
  coming. (v1: -90.84, 12.20% — the same risk profile.)

## Reproduce

From the supplied kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot PATH_TO_ENTRY --driver process
node cli/makefun.mjs check --kit . --repo PATH_TO_ENTRY --transcripts transcripts.tar.gz
```

The entry is `main.ts` at the repository root with the unmodified kit SDK
under `vendor/`, an OSI-approved LICENSE, and this README carrying the
three make.fun badges. Set the GitHub About website to the competition
page and add the `makefun` topic.
