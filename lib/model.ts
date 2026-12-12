// Token Launch Radar — valuation model.
//
// The board ranks every protocol in the sealed snapshot that records no token
// and is not a wrapped, staked or bridged product of a token that already
// trades. The house watchlist (TVL at or above the snapshot floor) is the
// floor of the board, never its ceiling: the same eligibility rule is applied
// down to the snapshot's own $5M cut, so early protocols are ranked beside
// the watchlist instead of being invisible until they cross $50M.
//
// Implied launch value, per protocol:
//
//   implied = TVL x category multiple x momentum x maturity x breadth
//
// - Category multiple: the median market-cap / TVL of snapshot protocols in
//   the same category whose token already trades, shrunk toward the global
//   median by sample size so a category with two comps cannot shout. This is
//   the model's anchor: what the market currently pays, per dollar of TVL,
//   for a launched token in this line of business.
// - Momentum: 1 + 0.55 * tanh(change_7d / 14). A protocol gaining TVL into a
//   launch is worth more than the same TVL leaking away; tanh keeps one wild
//   week from dominating. Unreported change_7d is neutral (x1.00) and costs
//   confidence instead of inventing a number.
// - Maturity: 0.82 + 0.28 * (1 - exp(-age_days / 600)), age counted from the
//   day DefiLlama began tracking the protocol to the snapshot date. A long
//   record with no token is a credible launch candidate; a protocol listed
//   last month has not yet proved it can hold TVL. Unknown listing date is
//   x0.92 and costs confidence.
// - Breadth: +2% per doubling of chain count, capped at +8%. Multi-chain
//   presence is distribution a launch can use.
//
// Every input is a snapshot field. Nothing is hardcoded per protocol: rename
// a protocol and its row moves only if its figures move. Protocols whose
// token already trades are never ranked; they serve only as the comparable
// set that prices the multiple, and the dashboard says so.
//
// The board value is the base case. Each row also carries a conservative
// (x0.45) and optimistic (x1.90) bound: a launch multiple is a distribution,
// and a single point estimate would pretend otherwise.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  // Everything below is extra context the dashboard renders; the gate reads
  // only the five fields above.
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  watchlist: boolean;
  multiple: number;
  multiple_comps: number;
  momentum: number;
  maturity: number;
  breadth: number;
  conservative_usd: number;
  optimistic_usd: number;
  confidence: number;
  farm_cost_usd: string;
  farm_time: string;
  why: string;
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols_total: number;
  watchlist_size: number;
  live_token_size: number;
  excluded_size: number;
  global_multiple: number;
  rows: BoardRow[];
}

/** Categories that are a wrapper, stake or bridge of a token that trades. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = [
  'Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini',
];

/** True when the snapshot records a trading token for this protocol. */
export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/**
 * True when a protocol belongs on the radar: no token recorded, and not a
 * wrapped / staked / bridged product of one that trades. This mirrors the
 * house watchlist rule without its TVL floor.
 */
export function isPreToken(p: Protocol): boolean {
  if (recordsToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) return false;
  return true;
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols[] or watchlist[]');
  }
  return raw;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

interface Multiple {
  value: number;
  comps: number;
}

/**
 * Category mcap/TVL multiples from protocols whose token already trades.
 * Ratios are clipped to [0.005, 2] before the median so one micro-cap
 * outlier cannot set a category's price, then shrunk toward the global
 * median with a prior weight of 12 observations: a category with a single
 * comparable protocol mostly inherits the global price, and only a deep
 * comparable set earns its own multiple.
 */
function buildMultiples(snapshot: Snapshot): { global: number; byCategory: Map<string, Multiple> } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (!recordsToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.005, 2);
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const global = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, Multiple>();
  for (const [category, ratios] of ratiosByCategory) {
    const shrunk = (ratios.length * median(ratios) + 12 * global) / (ratios.length + 12);
    byCategory.set(category, { value: clamp(shrunk, 0.03, 1.6), comps: ratios.length });
  }
  return { global, byCategory };
}

function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  return 1 + 0.55 * Math.tanh(change7d / 14);
}

function maturityFactor(age: number | null): number {
  if (age === null) return 0.92;
  return 0.82 + 0.28 * (1 - Math.exp(-age / 600));
}

function breadthFactor(chainCount: number): number {
  return 1 + Math.min(0.08, 0.02 * Math.log2(Math.max(1, chainCount)));
}

function confidenceScore(p: Protocol, age: number | null, comps: number): number {
  let score = 40;
  if (age !== null) score += 20;
  if (p.change_7d !== null) score += 15;
  score += Math.min(15, comps * 1.5);
  if (p.tvl_usd >= 50_000_000) score += 10;
  else if (p.tvl_usd >= 20_000_000) score += 5;
  if (p.change_7d !== null && Math.abs(p.change_7d) > 25) score -= 10;
  return Math.round(clamp(score, 5, 98));
}

const CHEAP_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'BNB Chain', 'Avalanche',
  'Solana', 'Sui', 'Aptos', 'Mantle', 'Scroll', 'Linea', 'zkSync Era',
  'Blast', 'Mode', 'Sei', 'Near', 'Ton', 'Tron', 'Hyperliquid L1',
]);

/** Cheapest chain to act on, and what a first month of activity costs there. */
function farmEconomics(p: Protocol): { chain: string; gas: string; capital: string } {
  const cheap = p.chains.find((chain) => CHEAP_CHAINS.has(chain));
  const chain = cheap ?? p.chains[0] ?? 'its home chain';
  const gas = cheap !== undefined
    ? '$2-$15 in network fees for a month of weekly actions'
    : chain === 'Ethereum'
      ? '$25-$120 in Ethereum gas for a month of weekly actions; batch actions and act off-peak'
      : '$5-$40 in network fees for a month of weekly actions';
  const capital = p.tvl_usd >= 500_000_000
    ? '$250-$1,000 of working capital to be a visible, ordinary user'
    : p.tvl_usd >= 100_000_000
      ? '$100-$500 of working capital to be a visible, ordinary user'
      : p.tvl_usd >= 20_000_000
        ? '$50-$250 of working capital; smaller TVL means a modest deposit still registers'
        : '$25-$100 of working capital; at this size consistency beats size';
  return { chain, gas, capital };
}

/** The core product action per category: what "using it" concretely means. */
function coreAction(category: string, name: string, chain: string): string {
  switch (category) {
    case 'Lending':
      return `Supply a major asset (ETH or a stablecoin) to ${name} on ${chain}, then borrow a small amount against it and repay within the week; both sides of the book are the usage a launch snapshot rewards.`;
    case 'Dexs':
      return `Swap through ${name} on ${chain} in both directions, then add a small two-sided liquidity position to its deepest pool and leave it working for at least four weeks.`;
    case 'Derivatives':
      return `Open a small, fully margined position on ${name} (${chain}), close it the same day, and repeat weekly; realised volume, not one large bet, is the footprint that counts.`;
    case 'Yield':
    case 'Yield Aggregator':
    case 'Onchain Capital Allocator':
      return `Deposit into a flagship ${name} vault on ${chain} and let it compound untouched for four to eight weeks; vault tenure is the signal, churn is not.`;
    case 'Risk Curators':
      return `Deposit into a vault ${name} curates on ${chain} through the lending market it serves, sized so you can leave it for eight weeks; curators reward sticky, boring capital.`;
    case 'RWA':
      return `Complete ${name}'s onboarding (expect identity checks for real-world assets), then hold a small position in its flagship product on ${chain} for a full quarter.`;
    case 'Chain':
      return `Bridge a small amount onto ${name}, then use two or three of its native applications weekly; a chain launch rewards wallets that live there, not tourists.`;
    case 'CDP':
      return `Mint a small amount of ${name}'s stablecoin against over-collateral on ${chain}, keep the position healthy for eight weeks, then repay and withdraw in full.`;
    case 'Basis Trading':
      return `Hold a delta-neutral position through ${name} on ${chain} for four weeks or more, rebalancing weekly; duration under management is the metric that matters.`;
    case 'Restaking':
    case 'Collateral Markets':
      return `Restake a modest amount through ${name} on ${chain}, delegate to an actively validated service if offered, and stay through at least one full reward epoch.`;
    case 'Prediction Market':
      return `Trade small, resolved markets on ${name} every week and keep a public track record; accuracy over volume is what a launch can point to.`;
    case 'Insurance':
      return `Buy a small cover policy through ${name} on ${chain} and renew it once; policyholders, not speculators, are this category's natural recipients.`;
    case 'Payments':
      return `Route real, small payments through ${name} weekly and keep the channel or account funded; payment volume over time is the only credible signal here.`;
    case 'Governance Incentives':
      return `Take part in ${name}'s incentive programme on ${chain} exactly as documented, voting or staking as directed, and never with borrowed size.`;
    case 'Stablecoin Wrapper':
      return `Wrap and unwrap a small stablecoin amount through ${name} on ${chain}, then hold the wrapped form for four weeks so the balance, not the click, registers.`;
    case 'Staking Pool':
      return `Stake a modest amount in ${name}'s pool on ${chain} and claim rewards on schedule for eight weeks; steady pool share beats a one-day spike.`;
    case 'CeDeFi':
      return `Use ${name}'s flagship product on ${chain} with a small balance for eight weeks, keeping records of every deposit and withdrawal for later verification.`;
    default:
      return `Use ${name}'s flagship product on ${chain} the way its documentation describes, with a small balance, weekly, for eight weeks; ordinary sustained usage is the footprint.`;
  }
}

/**
 * A concrete farm plan: verify, test small, act, persist, review, exit.
 * Every step names a cost, a duration or a check; none promises a token.
 */
export function farmPlan(p: Protocol, asOf: string): { steps: string[]; cost: string; time: string } {
  const category = p.category ?? 'Uncategorised';
  const { chain, gas, capital } = farmEconomics(p);
  const steps = [
    `Verify first (30 minutes, $0): reach ${p.name} only through its official documentation and social accounts, confirm the contract addresses there, and check whether a points programme, quest board or snapshot has ever been announced. Snapshot data as of ${asOf} records no token; that is a record, not a promise.`,
    `Test small (one session): from a fresh wallet, make one minimum-size transaction on ${chain} and confirm it settles and appears in the app before committing real size. Budget ${gas}.`,
    coreAction(category, p.name, chain),
    `Size it like a farmer, not a gambler: ${capital}. Never deposit money you cannot leave locked for eight to twelve weeks, and never loop leverage to inflate a balance.`,
    `Persist on a rhythm (about 15 minutes a week): repeat the core action weekly, claim any points or rewards on schedule, and keep a dated log of transactions so eligibility can be proved later.`,
    `Review and exit rules: re-check monthly whether a token, points conversion or snapshot date has been announced. Exit early if TVL falls more than 40% from the snapshot level, if withdrawals pause, or if the team goes silent for 60 days; a farm is an option, not a marriage.`,
  ];
  return {
    steps,
    cost: `${capital.split(';')[0]}; ${gas}`,
    time: 'Setup 1-2 hours, then ~15 min/week for 8-12 weeks',
  };
}

function moneyShort(usd: number): string {
  if (usd >= 1_000_000_000) return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(1)}M`;
  if (usd >= 1_000) return `$${(usd / 1_000).toFixed(0)}K`;
  return `$${usd}`;
}

/** One sentence on why this row ranks where it does, from its own figures. */
function whyLine(p: Protocol, multiple: Multiple, momentum: number, age: number | null): string {
  const parts = [
    `${moneyShort(p.tvl_usd)} TVL priced at ${multiple.value.toFixed(2)}x, the shrunk median mcap/TVL of ${multiple.comps} traded ${p.category ?? 'uncategorised'} comps`,
  ];
  if (p.change_7d === null) parts.push('7-day change unreported, so momentum is neutral');
  else parts.push(`7-day TVL ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% (momentum x${momentum.toFixed(2)})`);
  if (age === null) parts.push('listing date unknown');
  else if (age >= 730) parts.push(`${(age / 365).toFixed(1)} years tracked with no token recorded`);
  else if (age >= 180) parts.push(`${Math.round(age / 30)} months tracked with no token recorded`);
  else parts.push(`only ${age} days tracked, maturity discount applied`);
  return `${parts.join('; ')}.`;
}

/** Score the whole snapshot into the ranked board. Pure and deterministic. */
export function buildRadar(snapshot: Snapshot): Radar {
  const watchlist = new Set(snapshot.watchlist);
  const { global, byCategory } = buildMultiples(snapshot);
  const scored: BoardRow[] = [];
  let liveTokenSize = 0;
  let excludedSize = 0;

  for (const p of snapshot.protocols) {
    if (recordsToken(p)) {
      liveTokenSize += 1;
      continue;
    }
    if (!isPreToken(p)) {
      excludedSize += 1;
      continue;
    }
    const category = p.category ?? 'Uncategorised';
    const multiple = byCategory.get(category) ?? { value: clamp(global, 0.03, 1.6), comps: 0 };
    const age = ageDays(p.listed_at, snapshot.as_of);
    const momentum = momentumFactor(p.change_7d);
    const maturity = maturityFactor(age);
    const breadth = breadthFactor(p.chains.length);
    const implied = Math.max(
      1000,
      Math.round(p.tvl_usd * multiple.value * momentum * maturity * breadth),
    );
    const plan = farmPlan(p, snapshot.as_of);
    scored.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: plan.steps,
      category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      listed_at: p.listed_at,
      watchlist: watchlist.has(p.slug),
      multiple: round4(multiple.value),
      multiple_comps: multiple.comps,
      momentum: round4(momentum),
      maturity: round4(maturity),
      breadth: round4(breadth),
      conservative_usd: Math.round(implied * 0.45),
      optimistic_usd: Math.round(implied * 1.9),
      confidence: confidenceScore(p, age, multiple.comps),
      farm_cost_usd: plan.cost,
      farm_time: plan.time,
      why: whyLine(p, multiple, momentum, age),
    });
  }

  // Rank by implied value; ties break on TVL, then slug, so two runs of the
  // program write byte-identical output.
  scored.sort((a, b) =>
    b.implied_value_usd - a.implied_value_usd ||
    b.tvl_usd - a.tvl_usd ||
    (a.slug < b.slug ? -1 : 1),
  );
  scored.forEach((row, index) => {
    row.rank = index + 1;
  });

  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocols_total: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    live_token_size: liveTokenSize,
    excluded_size: excludedSize,
    global_multiple: round4(global),
    rows: scored,
  };
}

/**
 * Self-check against the gate's board rules. Returns the first problem found,
 * or null when the board is fit to hand in.
 */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previousValue = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    if (!known.has(row.slug)) return `slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} implied value is not a positive whole number`;
    }
    if (row.implied_value_usd > previousValue) return `implied value rises at rank ${row.rank}`;
    previousValue = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${row.slug} farm_steps holds ${row.farm_steps.length} steps, outside 3-12`;
    }
    for (const step of row.farm_steps) {
      const length = step.trim().length;
      if (length < 20 || length > 600) return `${row.slug} has a farm step of ${length} characters, outside 20-600`;
    }
  }
  const ranks = new Set(rows.map((row) => row.rank));
  for (let rank = 1; rank <= rows.length; rank += 1) {
    if (!ranks.has(rank)) return `rank ${rank} is missing`;
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is not on the board`;
  }
  if (new Set(rows.map((row) => row.implied_value_usd)).size < 2) {
    return 'every implied value is the same; that ranks nothing';
  }
  return null;
}

/** The dashboard's data file: one global, no network, no build step. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
