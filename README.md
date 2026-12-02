# stocks-race-24h-0400-dip-bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Hambaliii/stocks-race-24h-0400-dip-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Hambaliii/stocks-race-24h-0400-dip-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Dip-ladder bot for tokenized US stocks (NVDAX, QQQX, SPYX, TSLAX): buys $75 tranches into measured pullbacks from the rolling 60-minute high (20/40/70/110 bps tiers), takes a third of each tranche off at +1.2% and half the rest at +2.2%, holds the remainder to the end of the window, and cuts every tranche at a hard -3% disaster stop. Paper money only — no real funds trade.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <path-to-kit> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=jjjfbbvm&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
