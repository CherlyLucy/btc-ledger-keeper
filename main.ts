// BTC Ledger keeper: a concentrated, breakout bot for ETH/SOL/RAY quoted in BTC.
//
// Idea, from backtests on 200 days of 15-minute candles cut into cold-start 72h windows
// (the final's shape) plus the kit's practice window: churn is what kills this score.
// Every round trip pays 0.6% in fees and the score multiplies final BTC by
// (1 - worst drawdown), so this bot trades rarely, only into the strongest asset,
// at full size when it breaks out above its prior 14 hours of closes, and then
// lets the position run behind a trailing stop instead of exiting on signal noise. It keeps an exact mirror of the ledger
// (cash, quantities, pending fills at next open) so sizing decisions use real
// total holdings, and it never buys what it cannot pay for.
//
// Protocol agent-fun/btc-ledger/v1: one candle JSON line in, one decision line out.

const STEP_MS = 15 * 60_000;
const ASSETS = ['ETH', 'SOL', 'RAY'];

// Strategy parameters (chosen by walk-forward search; see README).
const WARMUP = 32;          // steps of history before the first entry (8h)
const MOM_K = 32;           // momentum lookback (8h)
const BRK_K = 56;           // breakout lookback: close above the prior 56 closes (14h)
const TRAIL = 0.025;         // trailing stop from the peak close since entry
const STOP = 0.03;          // hard stop from entry fill price
const COOLDOWN = 16;        // steps to wait after an exit before re-entering
const PCT = 100;            // position size, % of total holdings
const END_BUFFER = 2;       // no new entries this close to the end
const FALLBACK_STEP = 260;  // if nothing ever triggered, one small trade keeps the entry eligible
const FALLBACK_PCT = 20;

interface Candle { asset: string; t: number; open: number; high: number; low: number; close: number; }
interface Pending { asset: string; side: 'buy' | 'sell'; amount: number; t: number; }

let cash = 1.0; // BTC
const qty = new Map<string, number>(ASSETS.map((a) => [a, 0]));
const closes = new Map<string, number[]>(ASSETS.map((a) => [a, []]));
const latest = new Map<string, number>();
const entryPeak = new Map<string, number>();
const entryPrice = new Map<string, number>();
const entryStep = new Map<string, number>();
const cooldownUntil = new Map<string, number>(ASSETS.map((a) => [a, -1]));
let pending: Pending[] = [];
let traded = false;
let step = -1;
let lastT = -1;

function totalHoldings(): number {
  let e = cash;
  for (const a of ASSETS) e += (qty.get(a) ?? 0) * (latest.get(a) ?? 0);
  return e;
}

/** Log distance of the last close above the highest close of the prior BRK_K candles.
 *  Closes, not highs: the harness widens highs/lows to the widest possible ratio,
 *  so a close-over-highs breakout would almost never fire. */
function breakout(asset: string): number {
  const cl = closes.get(asset) ?? [];
  if (cl.length <= BRK_K) return -Infinity;
  const priorHigh = Math.max(...cl.slice(-BRK_K - 1, -1));
  return Math.log(cl[cl.length - 1] / priorHigh);
}

function momentum(asset: string): number {
  const cl = closes.get(asset) ?? [];
  if (cl.length <= MOM_K) return -Infinity;
  return Math.log(cl[cl.length - 1] / cl[cl.length - 1 - MOM_K]);
}

/** Apply fills for orders decided last step, at this step's opens, in decision order. */
function applyFills(candle: Candle): void {
  // Fills happen before the step's first line; the first line of a step is the
  // first asset in universe order that has a candle. We apply an order when its
  // own asset's next candle arrives (its open is the fill price); an order whose
  // asset skips the next step is rejected by the replay and dropped here.
  const keep: Pending[] = [];
  for (const p of pending) {
    if (p.asset !== candle.asset) { keep.push(p); continue; }
    if (candle.t !== p.t + STEP_MS) continue; // no candle at next step: rejected
    if (p.side === 'buy') {
      if (p.amount <= cash + 1e-12) {
        traded = true;
        cash -= p.amount;
        qty.set(p.asset, (qty.get(p.asset) ?? 0) + (p.amount * 0.997) / candle.open);
        if (!entryStep.has(p.asset)) {
          entryStep.set(p.asset, step);
          entryPeak.set(p.asset, latest.get(p.asset) ?? candle.open);
          entryPrice.set(p.asset, candle.open);
        }
      }
    } else {
      const sellQty = Math.min(p.amount, qty.get(p.asset) ?? 0);
      if (sellQty > 0) {
        qty.set(p.asset, (qty.get(p.asset) ?? 0) - sellQty);
        cash += sellQty * candle.open * 0.997;
        if ((qty.get(p.asset) ?? 0) <= 1e-15) {
          qty.set(p.asset, 0);
          entryStep.delete(p.asset); entryPeak.delete(p.asset); entryPrice.delete(p.asset);
          cooldownUntil.set(p.asset, step + COOLDOWN);
        }
      }
    }
  }
  pending = keep;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; high?: unknown; low?: unknown; close?: unknown };
  try { c = JSON.parse(line); } catch { return { action: 'hold' }; }
  if (c === null || typeof c !== 'object') return { action: 'hold' };
  const { asset, t, open, high, low, close } = c;
  const priceOk = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{1,20}$/.test(v);
  if (typeof asset !== 'string' || !ASSETS.includes(asset) || !Number.isSafeInteger(t)
      || !priceOk(open) || !priceOk(high) || !priceOk(low) || !priceOk(close)) {
    return { action: 'hold' };
  }
  const candle: Candle = {
    asset, t: t as number,
    open: Number(open) / 1e12, high: Number(high) / 1e12,
    low: Number(low) / 1e12, close: Number(close) / 1e12,
  };
  if (candle.t !== lastT) { step++; lastT = candle.t; }
  applyFills(candle);
  closes.get(asset)!.push(candle.close);
  latest.set(asset, candle.close);
  const held = (qty.get(asset) ?? 0) > 0;
  if (held) entryPeak.set(asset, Math.max(entryPeak.get(asset) ?? candle.close, candle.close));

  if (step < WARMUP || step >= 288 - END_BUFFER) return { action: 'hold' };

  if (held) {
    const peak = entryPeak.get(asset) ?? candle.close;
    const ddFromPeak = 1 - candle.close / peak;
    const gain = candle.close / (entryPrice.get(asset) ?? candle.close) - 1;
    if (ddFromPeak > TRAIL || gain < -STOP) {
      pending.push({ asset, side: 'sell', amount: qty.get(asset) ?? 0, t: candle.t });
      return { action: 'sell', pct: 100 };
    }
    return { action: 'hold' };
  }

  // Flat in this asset: enter only the strongest asset, one position at a time.
  if (step <= (cooldownUntil.get(asset) ?? -1)) return { action: 'hold' };
  if (ASSETS.some((a) => (qty.get(a) ?? 0) > 0)) return { action: 'hold' };
  if (pending.some((p) => p.side === 'buy')) return { action: 'hold' };
  const moms = ASSETS.map(momentum);
  if (momentum(asset) < Math.max(...moms) - 1e-12) return { action: 'hold' };
  const fallback = !traded && step >= FALLBACK_STEP;
  if (!fallback && !(breakout(asset) > 0 && momentum(asset) > 0)) return { action: 'hold' };
  const pct = fallback ? FALLBACK_PCT : PCT;
  const spend = (totalHoldings() * pct) / 100;
  const reserved = pending.filter((p) => p.side === 'buy').reduce((s, p) => s + p.amount, 0);
  if (spend > cash - reserved + 1e-12) return { action: 'hold' };
  pending.push({ asset, side: 'buy', amount: spend, t: candle.t });
  return { action: 'buy', pct };
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
