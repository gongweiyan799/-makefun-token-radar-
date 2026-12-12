# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/gongweiyan799/-makefun-token-radar-/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/gongweiyan799/-makefun-token-radar-/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An entry for make.fun's **Build the best token launch radar** (token-radar-01).

The board ranks every protocol in the sealed DefiLlama snapshot that records
no token and is not a wrapped, staked or bridged product of a token that
already trades — all 40 watchlist protocols (TVL at or above the $50M floor)
plus the earlier pre-token protocols below that floor, down to the snapshot's
own $5M cut. Each row carries an implied launch value with a conservative /
optimistic range, a confidence score, the reasoning in one sentence, and a
concrete, costed farm plan.

## The model

```
implied value = TVL x category multiple x momentum x maturity x breadth
```

- **Category multiple** — the median market-cap/TVL of same-category
  protocols in the snapshot whose token already trades, shrunk toward the
  global median by sample size (prior weight 12, comp ratios clipped to
  [0.005, 2] before the median) and clipped to [0.03, 1.6].
  Traded tokens price the board; they are never ranked on it.
- **Momentum** — `1 + 0.55 * tanh(change_7d / 14)`. Unreported 7-day change
  is neutral (x1.00) and reduces confidence instead of inventing a figure.
- **Maturity** — `0.82 + 0.28 * (1 - exp(-age_days / 600))`, age from the day
  DefiLlama began tracking the protocol to the snapshot date. Unknown listing
  date is x0.92 with reduced confidence.
- **Breadth** — +2% per doubling of chain count, capped at +8%.

The board value is the base case; each row also shows conservative (x0.45)
and optimistic (x1.90) bounds. Confidence (0-100) reflects data completeness,
comparable-set size, TVL scale and 7-day stability. Every input is a snapshot
field; nothing is hardcoded per protocol.

Farm plans are generated per category (lending, DEX, vault, RWA, chain, ...)
and parameterised by the protocol's cheapest chain and TVL tier: verify
official channels, test small, perform the core product action, size
conservatively, persist weekly for 8-12 weeks, and follow explicit review /
exit rules. Costs and time are stated on every row.

## Run it

Node 22.18 or later, standard library only, no network:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

In the grader the snapshot is at `/input/snapshot.json` and output goes to
`/output`. The program writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` (via the vendored `vendor/makefun-board.ts`,
copied verbatim from the competition kit). It is deterministic: same snapshot
in, same bytes out. Open `out/dashboard/index.html` in a browser to use the
board — filters, preset views, sorting and a per-protocol detail drawer work
offline. Deep links such as `index.html?preset=watchlist` or
`index.html?slug=gauntlet` open the page in that state.

## Layout

- `main.ts` — entrypoint: snapshot in, gate-shaped output out, self-checks
  the board before writing it.
- `lib/model.ts` — eligibility rule, valuation model, farm-plan generation,
  board validation.
- `dashboard/` — static page (`index.html`, `app.css`, `app.js`), no external
  assets; reads `../data.js`.
- `screenshots/` — board, detail view and filtered view captures.
- `vendor/makefun-board.ts` — make.fun kit library, verbatim, for
  `buildDossier`.

## Limitations

- "Records no token" is DefiLlama's record, not proof a token does not exist;
  a listed protocol may have a token its record does not carry.
- The snapshot is sealed at its `as_of` date. TVL, growth and listings move;
  the board does not.
- Category multiples are medians of a small, survivorship-biased comparable
  set (only protocols that launched and kept a market cap). Shrinkage and the
  conservative bound exist because of this, not instead of it.
- Implied value assumes a launch at today's record. It is not a prediction
  that a token will launch, when, or on what terms — and not investment
  advice. Farm plans assume small, ordinary usage; verify every contract
  address through official channels before transacting.
