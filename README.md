# Real Assets Dashboard

Fund-grade local dashboard for a real-assets fund: gold, silver, platinum, palladium, copper and bitcoin. It covers:
- portfolio accounting and investor reporting;
- markets and futures term structure;
- a quant lab (spreads, butterflies, seasonality, relative value) with out-of-sample validation;
- macro and AI analyst briefs;
- validated ML direction models;
- a market-data center.

**Modules.** The dashboard ships two switchable product modules: the **Real Assets Fund** (the features above) and **Commodity Procurement**, for the corn, wheat, soybean meal, sugar and barley malt a food and beverage group buys: requirements, coverage against policy, a price outlook with a tracked error record, buying strategy and landed cost, the book with approvals and a hash-chained audit trail, and a printable committee report. Markets, Quant Lab, Macro, Intelligence and the Data Center serve both. Both modules run by default; switch them in Settings → Modules (admin PIN) or with `MODULES` in `.env`. See [docs/procurement/README.md](docs/procurement/README.md) and [docs/procurement/MODULES.md](docs/procurement/MODULES.md).

- **Install and operate:** see [docs/SETUP.md](docs/SETUP.md).
- **Start:** double-click `Start Real Assets Dashboard.cmd` (or `npm start`), then open http://localhost:3100.
- **Developers:** see [CLAUDE.md](CLAUDE.md) for architecture and commands (`npm run dev`, `npm test`, `npm run e2e`).
