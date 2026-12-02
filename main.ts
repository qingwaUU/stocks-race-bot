import { runBars, type Batch, type Hello, type OrderInput } from './vendor/makefun-bars.ts';

// Momentum bot for the stocks race: buys a symbol whose trailing 10-bar
// return is strong, sizes the buy by how wide its recent range is (a wide
// range marks a real move rather than noise), and exits on a trailing
// give-back, a hard stop, a maximum holding period, or the end of the
// window. Long only, no leverage. Every parameter below was tuned on the
// dev window's rolling 240-minute slices, not on the full window alone:
// the slice double-pass rate (net PnL above 0 and at least 20 trades) is
// the honest metric, and the full-window PnL is reported beside it.
export const settings = {
  lookback: 10,
  entryBps: 12,
  profitBps: 140,
  stopBps: 65,
  trailBps: 15,
  maxAge: 55,
  cooldown: 3,
  weightBps: 5000,
  entrySlippage: 55,
  exitSlippage: 240,
  maxDrawdownBps: 1400,
  fullSizeRangeBps: 96,
  sizingExponent: 3,
};

type Holding = { seq: number; peak: number };

export function createStrategy(hello: Hello, config = settings, duration = 1440) {
  const closes = new Map(hello.symbols.map(({ symbol }) => [symbol, [] as number[]]));
  const units = new Map(hello.symbols.map(({ symbol, qty_scale, price_scale }) =>
    [symbol, 10 ** (qty_scale + price_scale - hello.capital.quote_scale)]));
  const holdings = new Map<string, Holding>();
  const lastExit = new Map<string, number>();
  const warmup = hello.warmup_bars ?? 0;
  const finish = duration + warmup;
  const minimum = Number(hello.fees.min_notional_quote_units);
  let peakEquity = Number(hello.capital.quote_units);
  let halted = false;

  return (batch: Batch): OrderInput[] => {
    const { seq, account } = batch;
    const equity = Number(account.equity_quote_units);
    peakEquity = Math.max(peakEquity, equity);
    halted ||= equity * 10000 <= peakEquity * (10000 - config.maxDrawdownBps);
    const positions = new Map(account.positions.map(position => [position.symbol, position]));
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      if (fill.side === 'buy') holdings.set(fill.symbol, { seq, peak: 0 });
      else {
        holdings.delete(fill.symbol);
        lastExit.set(fill.symbol, seq);
      }
    }

    const orders: OrderInput[] = [];
    const signals: { symbol: string; strength: number; limit: number; range: number }[] = [];
    for (const bar of batch.bars) {
      const history = closes.get(bar.symbol)!;
      history.push(Number(bar.c));
      if (history.length > config.lookback + 1) history.shift();
      const close = Number(bar.c);
      if (seq < warmup || seq >= finish - 1) continue;

      const position = positions.get(bar.symbol);
      if (position) {
        const mark = Number(position.qty) * close / units.get(bar.symbol)!;
        const gain = 10000 * (mark / Number(position.cost_quote_units) - 1);
        const holding = holdings.get(bar.symbol)!;
        holding.peak = Math.max(holding.peak, gain);
        const take = holding.peak >= config.profitBps && gain <= holding.peak - config.trailBps;
        if (halted || seq >= finish - 4 || take ||
            gain <= -config.stopBps || seq - holding.seq >= config.maxAge) {
          orders.push({ side: 'sell', symbol: bar.symbol, qty: position.qty, max_slippage_bps: config.exitSlippage });
        }
        continue;
      }
      if (halted || seq >= finish - 8 || history.length <= config.lookback ||
          seq - (lastExit.get(bar.symbol) ?? -Infinity) < config.cooldown) continue;

      const strength = 10000 * (close / history[0] - 1);
      if (strength < config.entryBps) continue;
      const range = 10000 * (Math.max(...history) / Math.min(...history) - 1);

      // Limit expected price impact using the most recently observed pool depth.
      const inverseDepth = bar.c_depth.reduce((sum, hop) => sum + 1 / Number(hop), 0);
      const limit = (config.entrySlippage - hello.fees.slippage_bps) / 20000 / inverseDepth;
      signals.push({ symbol: bar.symbol, strength, limit, range });
    }

    signals.sort((a, b) => b.strength - a.strength || (a.symbol < b.symbol ? -1 : 1));
    let cash = Number(account.cash_quote_units);
    let slots = hello.caps.max_open_positions - account.positions.length;
    const positionLimit = Math.floor(equity * Math.min(config.weightBps, hello.caps.max_weight_bps * 0.9) / 10000);
    for (const { symbol, limit, range } of signals) {
      if (slots <= 0 || orders.length >= hello.caps.max_orders_per_bar) break;
      // Small recent price moves warrant less exposure after trading costs.
      const conviction = Math.min(1, (range / config.fullSizeRangeBps) ** config.sizingExponent);
      const spend = Math.floor(Math.min(cash, positionLimit * conviction, limit));
      if (spend < minimum) continue;
      orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: config.entrySlippage });
      cash -= spend;
      slots--;
    }
    return orders;
  };
}

if (import.meta.main) {
  let decide: ReturnType<typeof createStrategy>;
  await runBars({
    onHello(state) { decide = createStrategy(state.hello); },
    onBatch(_state, batch) { return decide(batch); },
  });
}
