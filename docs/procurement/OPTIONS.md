# Commodity Procurement — the options program

How the module protects a price with futures and options, says each month what to do and what it costs, and follows every option to its expiry.

The engine and the rules are in code:
- **Structures:** `shared/procurement/hedgeStructure.ts`.
- **Monthly plan:** `shared/procurement/hedgePlan.ts`.
- **Expiry:** `shared/procurement/optionLifecycle.ts` (the decision) and `server/procurement/optionActions.ts` (the actions).
- **Pricing:** `server/procurement/optionPricer.ts`.

## 1. Three layers, kept apart

| Layer | What it is | Who approves | Who executes |
|---|---|---|---|
| **Physical** | Tonnes bought from a supplier: at a fixed price, or on basis with the futures fixed later | Head of Procurement, CFO or Risk Committee (by size) | Desk |
| **Futures** | Exchange futures bought to lock a price | Treasury, CFO or Risk Committee | Treasury, CFO or Risk Committee, never the approver |
| **Options** | Calls bought to cap a price; zero-cost collars (a bought call and a sold put) | Treasury, CFO or Risk Committee; the Head of Procurement **advises** | Treasury, CFO or Risk Committee, never the approver |

The coverage ladder counts each layer:
- **Physical** at its tonnes.
- **Futures** at one.
- **Options** at their delta.

Strategy › Monthly plan draws them in separate colours, with "bought, price still open" and "open" beside them.

## 2. Each month: lock, call or collar

For every month from three months out that needs price protection, the engine compares three ways to protect the same tonnes:

| Structure | Paid now | Worst case | Best case |
|---|---|---|---|
| Lock (fix futures) | nothing | the forward | the forward |
| Call capped at budget | the premium | budget + premium | no floor: a fall is passed on |
| Zero-cost collar | about nothing (the sold put is margined) | its cap | its floor |

The rule, decided on 2026-11-19, is value-driven:
1. **Price under the 80th percentile of its history:** lock.
2. **At or above it:** a call if its premium is within 5 % of the forward.
3. **Otherwise:** a zero-cost collar, where the band allows one.
4. **Otherwise:** lock.

Under the futures-based outlook the three cost the same on average. The choice is about the worst case and cash now, never a forecast the engine does not have. Every figure is modeled: Black-76 on the contract's realised volatility, the 13-week T-bill rate, and time to the option's last trading day. A broker's quote can replace the model premium; its implied volatility is then stored.

## 3. From advice to execution

1. **The desk sends a card to committee.** A call becomes one option leg; a collar becomes two legs under one structure, governed as one.
2. **The Head of Procurement may advise** (support, oppose or a note) while the approval is open. Advice never moves the approval.
3. **Treasury, the CFO or the Risk Committee approve** within their limit.
4. **A different signatory executes** (the four-eyes rule).

Each persona sees what waits on it:
- **Overview:** "Waiting on you", which lists the approvals the persona can move and, for Treasury, the CFO and the Risk Committee, every option inside its expiry window or past expiry and still open (never for the signatory who approved it).
- **Book › Approvals:** "Needs me".
- **Monthly plan:** "this month", grouped by who acts next.

## 4. At expiry: exercise, sell or let lapse

From ten business days before an option's last trading day, the Expiry watch on the Monthly plan gives the decision. It is judged today, at the latest settle:
- **Out of the money:** let it lapse; any time value left is the most a sale would fetch.
- **In the money, its months already priced:** sell it. It protects tonnes that need no protection, and selling keeps the time value that exercising gives up.
- **In the money, tonnes still open:** let it exercise at expiry into a long futures position, fixed later against a basis purchase. Or sell it and buy the physical.
- **A collar below its floor:** the sold put will be assigned, a long futures position at the floor.
- **After expiry:** the exchange's outcome at the expiry-day settle, to be recorded with **Settle at expiry**.

The same decision appears in the Overview's "Waiting on you" for each signatory who may take it. The actions are on Book › Positions, open to the derivative signatories (never the approver):
- **Sell.**
- **Exercise:** a single bought option. A collar's call is never exercised alone while its put is live.
- **Settle at expiry:** at the expiry-day settle only.

An exercised or assigned leg closes at its intrinsic value and becomes a futures position at that settle. The day's P&L is unchanged, and the new future names its parent. The nightly mark settles options past expiry when the expiry-day settle is stored. An alert warns as an option enters its window, and again if it is past expiry and still open.

When physical purchases price a month to its target while hedges still sit on it, the month says **Unwind**.

## 5. Risk and evidence

- **Cost at risk** prices every option at its payoff on each simulated path. A call caps the month at strike plus premium; a collar holds it between floor and cap. The strategy's "after" side prices an option card as the legs it would book.
- **The decision backtest's `ladder_options` strategy** replays ladder_model's tonnes. Where the rule picks an option, it buys an at-the-money call or a zero-cost collar on the futures, priced at the time. It is compared with the ladder's own locks, month by month.
  - **First run (demo history, 2015–2026), split against a control** (the same tranches locked on futures at the decision, physical at the same last cell). The options themselves:
    - corn −25 PHP/t (CI −73 … 5);
    - feed wheat −11;
    - milling wheat −30 (CI −117 … 36);
    - soybean meal +12.
  - **Reading it:** small, and significant on no line. Most of the gap against the ladder's full locks (corn −168, milling wheat −228) comes from leaving basis, freight and FX open until the physical purchase, not from the options. It is one price history, mostly the 2020–22 episode.
  - **Cards:** option cards stay "untested". The rule is the policy's choice; this evidence sits beside it on the Evidence tab.

## 6. The demo

The demo book (seed only) holds:
- **A corn zero-cost collar** on ZCK27 for May-27: advised, approved by the CFO, executed by Treasury.
- **A corn call** on ZCN27 for Jul-27: advised and waiting for a signatory.
- **A corn call on ZCZ26** expiring 20 November 2026: the Expiry watch's live case.
- **The milling-wheat call** on ZWH27.

See DEMO.md, Beat 4b.
