# Commodity Procurement — governance (Stage 5)

Who may do what to a purchase, a hedge, a budget, a supplier award or a policy exception; how a
request is sized and routed; what the audit log guarantees; and what the demo does **not** do.
The code is `server/procurement/governance.ts` over the transition table, the delegation-of-
authority ladders and the policy in `shared/procurement.ts`; the audit chain is in
`server/procurement/repo.ts`; the tables are migration `083_procurement_governance.sql`. Where
this page and a module header disagree, the header wins.

## 1. What governance does

Every governed write goes through an **approval**: a row that names the subject (a draft contract
or hedge, or an evidence-sized budget, supplier award or policy exception), sizes it in pesos,
routes it to the lowest tier whose authority covers it, records who made it and who decided it,
and pins the policy version it was judged against. State changes are checked on the server against
the transition table, the ladders, maker-checker and the breach rule; the subject moves with the
approval inside the same database transaction as the audit rows; refusals come back as typed
errors with the sentence the UI shows. Nothing is enforced in the browser.

## 2. The five personas

| Persona | Label | Role |
|---|---|---|
| `desk` | Desk (buyer) | Drafts and submits requests, withdraws them, executes approved **physical** purchases. The default when no header is sent. |
| `head_procurement` | Head of Procurement (the Procurement Director) | Approves, rejects, escalates and supersedes physical requests within the physical limit. No derivative authority: on a derivative proposal it **advises** (support, oppose or a note, `POST /approvals/:id/advice`), which never moves the approval. |
| `treasury` | Treasury | Approves, rejects, escalates, supersedes and **executes derivative and FX legs** within the derivative limit. No physical authority. |
| `cfo` | CFO | Both ladders, within the CFO limit; may escalate to the Risk Committee; **executes derivative and FX legs** it did not approve. |
| `risk_committee` | Risk Committee | Unlimited on both ladders; the destination of every policy breach; **executes derivative and FX legs** it did not approve. |

Why Treasury: the group's derivatives and FX are "executed through SMC" group treasury, and
`Hedge.executedVia` defaults to `SMC`. The desk never trades a derivative; Treasury never buys
grain. The two ladders below make that split a rule rather than a convention.

The persona is read from the `X-Persona` request header. A missing or empty header means `desk`;
an unknown value is a `400 invalid_persona` naming the allowed five. **The header is asserted by
the client and never authenticated**; every persona-dependent response carries
`authenticated: false`, and the UI shows "Demo persona · not authenticated" under `/procurement`.

## 3. The two delegation-of-authority ladders

Limits are in pesos because the group reports in pesos; the USD equivalent is shown beside them
at the 63.65 budget rate. A limit of `0` is "no authority on this ladder"; `null` is unlimited.
The values are **illustrative** (`DEFAULT_DOA.note`), flagged as a proposal until calibrated with
the client.

| Persona | Physical (contracts, budgets, supplier awards, policy exceptions) | Derivative and FX (hedges) |
|---|---|---|
| Desk | 0 | 0 |
| Head of Procurement | ₱320,000,000 ≈ $5.0 M | 0 |
| Treasury | 0 | ₱320,000,000 ≈ $5.0 M |
| CFO | ₱1,600,000,000 ≈ $25.1 M | ₱1,600,000,000 ≈ $25.1 M |
| Risk Committee | unlimited | unlimited |

Approval chains: physical `head_procurement → cfo → risk_committee`; derivative
`treasury → cfo → risk_committee`. A subject's ladder follows its type: `hedge` → derivative,
everything else → physical.

**Required tier** (`requiredTier`): the lowest tier in the ladder's chain whose limit is unlimited
or covers the notional; a notional above every limit lands on the last tier; a **policy breach
routes to the Risk Committee regardless of size**.

**Sizing** (`notionalFor`): a contract is `quantity × fixed price` (USD at the resolver's spot,
AUD through the AUD cross, PHP as is; a locked contract rate comes first), or, for a basis or
to-be-fixed contract, `(stored settle of its futures leg + basis) × quantity`; a commodity hedge
is `lots × point value × price`; an FX leg is its USD notional; a budget, supplier award or policy
exception carries `notionalPhp` or `notionalUsd` and the line in its evidence. A missing settle or
FX rate is a `422 no_reference_price` naming the fix, never 0. The notional, its price source and
FX source are written into the approval's evidence.

**Within limit** means two things at once: the persona's limit on the ladder covers the notional
**and** the persona ranks at or above the approval's required tier (by position in the chain). So
a CFO whose limit covers a breached item is still refused: the breach made the Risk Committee the
required tier.

## 4. The transition table

`TRANSITIONS` in `shared/procurement.ts`; `checkTransition` names the first failing rule in this
order: no such transition from the state → the persona may not take it → maker-checker → four-eyes on
execution → limit.

| From | Action | To | Physical ladder | Derivative ladder | Rules |
|---|---|---|---|---|---|
| draft | submit | submitted | desk | desk | — |
| draft | withdraw | withdrawn | desk | desk | — |
| submitted | approve | approved | head_procurement, cfo, risk_committee | treasury, cfo, risk_committee | within limit, not the maker |
| submitted | reject | rejected | head_procurement, cfo, risk_committee | treasury, cfo, risk_committee | not the maker |
| submitted | escalate | escalated | head_procurement, cfo | treasury, cfo | — |
| submitted | withdraw | withdrawn | desk | desk | — |
| escalated | approve | approved | cfo, risk_committee | cfo, risk_committee | within limit, not the maker |
| escalated | reject | rejected | cfo, risk_committee | cfo, risk_committee | not the maker |
| escalated | escalate | escalated | cfo | cfo | — |
| escalated | withdraw | withdrawn | desk | desk | — |
| approved | execute | executed | desk | treasury, cfo, risk_committee | derivative: not the approver |
| approved | supersede | superseded | head_procurement, cfo | treasury, cfo | — |

`rejected`, `withdrawn`, `executed` and `superseded` are terminal.

Side-effects on the subject, in the same transaction: submit moves a draft contract or hedge to
`submitted` and links the approval id; approve moves it to `approved`; execute opens it (`open`; a
hedge keeps the `executedVia` the desk recorded — SMC, a bank or a broker); reject and withdraw
return it to `draft`; supersede cancels it. The subject's status must agree with the approval
before it moves (a contract cancelled by hand cannot be executed): otherwise the whole transition
rolls back as `409 invalid_transition`.

## 5. Maker-checker

`approve` and `reject` require the acting persona to differ from the maker (`makerPersona`, the
persona stored at submission). The sentence is "Approver must differ from the maker". Through the
API only the desk can submit, so the maker is the desk in every live flow and the desk is refused
earlier as `persona_not_allowed`; the rule is enforced on the stored maker regardless, so an
approval created with another maker (a seeded or imported row) cannot be decided by that persona.
In the demo this compares persona labels, nothing more (see section 10).

**Four-eyes on execution (derivative ladder).** `execute` of a derivative or FX leg requires the
acting persona to differ from the one that approved it (`decidedBy`): a hedge Treasury approved is
executed by the CFO or the Risk Committee, one the CFO approved by Treasury or the Risk Committee.
The refusal is `403 approver_cannot_execute`, "Approved by Treasury: another derivative signatory
(Treasury, CFO or Risk Committee) executes". A physical purchase is executed by the desk as before.

**Acting on an open position (options program Stage 6).** Selling (`POST /hedges/:id/close`), exercising
(`/exercise`) and settling at expiry (`/expire`) an executed derivative are trades too: Treasury, the CFO or
the Risk Committee, never the persona that approved it (`403 persona_not_allowed` for the desk and the Head
of Procurement, `403 approver_cannot_execute` for the approver). The close is recorded with its reason
(`sold`, `exercised`, `assigned`, `lapsed`).
- **Exercise** (early, American): a bought single option in the money at the settle given or stored; a
  collar's leg is never exercised alone (the sold put would be left naked: sell the collar or settle it).
- **Settle at expiry**: on or after the last trading day, at the expiry-day settle only. Every open leg
  gets the exchange's outcome: a bought leg in the money is exercised, a sold one assigned, the rest lapse.
- **P&L-neutral convention**: an exercised or assigned leg closes at its intrinsic value and becomes a
  futures position entered at that settle, on the same months and approval, its parent named; a lapsed
  leg is `expired` at 0.
- **The nightly mark job** settles, as `system`, every open option past its expiry whose expiry-day settle
  is stored. One without that settle raises a breach alert and waits for the signatories.

What to do before expiry is advice, shown on Strategy › Monthly plan (Expiry watch, `optionLifecycle.ts`):
- **Lapse** out of the money.
- **Sell** in the money when its months are already priced.
- **Exercise at expiry, or sell and buy the physical,** when tonnes are still open.
- **For a collar below its floor,** expect the sold put to be assigned.

## 6. Escalation

`escalate` raises the required tier to the tier **above the acting persona** in the ladder's
chain, never below the current tier (a head escalating an item already at CFO tier leaves it at
the CFO). A policy breach always lands on `breachRoutesTo` (the Risk Committee). From
`escalated` only the CFO and the Risk Committee can decide; the persona that held the action before
sees "Escalated — requires CFO".

## 7. Policy-breach routing

Before an approval is created the server asks whether approving the subject would breach policy,
by simulation through the pure coverage ladder on the subject's delivery months only: the ladder
is built without and with the subject counted as approved, and a `p10_cap`, `above_max` or
`hedge_ceiling` breach that stands afterwards **and** that the subject made worse is a breach
(buying into a month already over its maximum still counts; a sell hedge never trips the
ceiling). A month the ladder cannot judge (no base requirement, no policy band, already past) is
listed as `unjudged`, never passed as clean: the approval then routes on size alone and its
evidence says so. An FX leg carries no tonnes and is judged on the BSP rule only: at or above the
documentation threshold (US$1 M) without its documents is a breach. A policy exception is a breach
by construction; budgets and supplier awards never are. A breach sets `policyBreach`, routes to the
Risk Committee and is written into the evidence with its reasons.

## 8. Error codes and the sentences the UI shows

| HTTP | `error` | When | Sentence |
|---|---|---|---|
| 400 | `invalid_persona` | Unknown `X-Persona` | the allowed list |
| 400 | zod | A malformed body or as-of date | the schema issues |
| 403 | `persona_not_allowed` | The persona may not take the action on this ladder | "Only the desk can submit" · "Treasury cannot approve a physical purchase" · "Escalated — requires CFO" |
| 403 | `maker_checker` | Approver is the maker | "Approver must differ from the maker" |
| 403 | `approver_cannot_execute` | The persona that approved a derivative tries to execute it | "Approved by Treasury: another derivative signatory (Treasury, CFO or Risk Committee) executes" |
| 403 | `doa_exceeded` | Limit does not cover, or rank below the required tier; carries `requiredTier`, `limitPhp`, `limitUsd`, `ladder` | "Exceeds the Head of Procurement physical limit of ₱320 M (≈ US$5.0 M) — requires CFO" (the USD figure at the 63.65 budget rate, the one tick governance sizes with — `fx.ts governanceFx`, the same the ladder table above uses) · "Requires CFO" (the limit covers but the tier sits above) · "Policy breach — requires Risk Committee" |
| 404 | `not_found` | No such approval or subject | — |
| 409 | `invalid_transition` | No such transition from the state, the subject disagrees, an open approval already exists | "Execute is not available from submitted" |
| 422 | `no_reference_price` | No settle or FX rate to size the subject | the fix (which job refreshes what) |

Every page view also carries, per approval row, `allowedActions` for the viewing persona and a
`blockedReason` sentence for each other action, computed by the same code; the server re-checks
on every write.

## 9. The audit log and how to verify it

Every governed write appends rows to `proc_audit_log`: the approval's own row (entity `approval`,
with `before`/`after` snapshots of state, required tier, decider and note, and a `context` naming
the subject, the ladder, the actor's limit and the side-effect) plus the subject's own row (entity
`contract` or `hedge`) whenever its status moved. Creation and submission write `create` then
`submit`. Policy appends, coefficient patches, CFO overrides and reverts audit themselves.

The chain: `row_hash = sha256((prev_hash ?? '') + '|' + canonicalJson(payload))` where the payload
is the row's ten fields `entity`, `entityId`, `action`, `actorPersona`, `actorNote`, `reason`,
`before`, `after`, `context`, `at`, and canonical JSON means object keys sorted recursively,
`undefined` serialised as `null`, no whitespace. The `before`/`after`/`context` columns store that
same canonical text, so the hash can be recomputed from the row alone. `at` is set in TypeScript
inside the mutation's transaction and is part of the hash.

Verification: `GET /api/procurement/audit/verify` recomputes every row from the first and answers
`{ ok, rows, brokenAt, head }` — `brokenAt` is the id of the first row whose hash or previous link
does not match, or whose payload columns are not JSON; `head` is the last hash. The Book page shows
"Chain verified" from this response.

The file-level guarantee: two triggers, `BEFORE UPDATE` and `BEFORE DELETE` on `proc_audit_log`,
abort with "proc_audit_log is append-only", so append-only is a property of the database file,
not of the code. The chain makes tampering **detectable**, not impossible: whoever holds the file
can rewrite the whole chain; a pilot exports it to WORM storage (section 10). Audit rows survive
`clearDemo` (they carry `tag = 'DEMO'`, and the demo counters report them).

## 10. Demo-grade versus pilot

| Concern | Demo (now) | Pilot (needed) |
|---|---|---|
| Identity | `X-Persona` header, client-asserted; nobody is authenticated; every response says `authenticated: false` | SSO / OIDC; the persona derived server-side from the identity |
| Roles | Server-enforced per header value; maker-checker compares persona labels | Server-side roles bound to identities; maker-checker on user ids |
| Configuration writes (`PUT /policy`, budgets, coefficients, landed-cost params, tariffs, freight routes, plan volumes) | Admin PIN, pre-registered in `server/routes/index.ts`; the module gate (403 `module_disabled`) is checked before the PIN (401 `admin_required`) | Role-based, audited to an identity |
| Limits | Illustrative ₱320 M / ₱1.6 B; the real committee structure is unknown | Calibrated with the client and the board resolution |
| Transport | Localhost only (`HOST=127.0.0.1`), CORS to localhost | TLS, reverse proxy, backups |
| Audit | Hash chain + triggers, verify endpoint | WORM export of the chain, retention policy |
| Hedge accounting | Nothing designated; MTM through P&L; a documentation pack | PFRS 9 designation and effectiveness testing outside this tool |
| Notional pricing | Stored settles and the one FX resolver; a missing price is a 422 | Same, on a maintained price store |

## 11. A three-minute demo of the approval flow over the API

The script below uses the endpoint paths of the frozen contract (`shared/procurement-views.ts`
header); the router that serves them is Stage 5's S5-8 and its `router.test.ts` is the verifier of
this flow. The demo database (S5-10) holds **DEMO-APR-0001**: submitted by the desk on a B-MEG corn
contract of 60,000 t from the US Gulf for April 2027 (`DEMO-CT-0011`), sized at US$14,199,441 ≈
US$14.2 M, ≈ ₱903.8 M at the 63.65 budget rate (the 12M forward-strip average, Modeled — the one
tick governance sizes with, `fx.ts governanceFx`, over HTTP and in the seed alike) — above the
head's ₱320 M and below the CFO's ₱1.6 B, so its required tier is the CFO. Its id is `1` on a freshly
seeded database only: the database assigns the ids and they continue after `proc:clear-demo` +
`proc:seed-demo` (DEMO-APR-0001 is then `7` when the seed's six approvals were the only ones), so resolve it by its subject — `GET
/api/procurement/approvals?commodity=corn`, the row whose `subjectId` is `DEMO-CT-0011` — or from
the label → id map the seed prints; the steps below write `1` for the fresh database. Start the
server with `MODULES=procurement DB_PATH=data/demo.db npm run dev:server`; the API listens on
`http://127.0.0.1:3001`.

1. **What the head may do** (0:00).
   `GET /api/procurement/persona` with `X-Persona: head_procurement` → `limitsPhp.physical:
   320000000`, `authenticated: false`. `GET /api/procurement/approvals/1` → `state: submitted`,
   `requiredTier: cfo`, `notionalPhp ≈ 903,800,000`. The Book view (`GET /api/procurement/views/book`,
   persona-scoped per the views contract) carries the same row with `allowedActions: ["reject",
   "escalate"]` and `blockedReason.approve: "Exceeds the Head of Procurement physical limit of
   ₱320 M (≈ US$5.0 M) — requires CFO"` (the USD figure at the 63.65 budget rate); had the head's
   limit covered the notional with the tier still above, the sentence would read "Requires CFO".
2. **The head tries anyway** (0:40).
   `POST /api/procurement/approvals/1/approve` with `X-Persona: head_procurement` and body
   `{ "reason": "within plan" }` → `403 { "error": "doa_exceeded", "requiredTier": "cfo",
   "limitPhp": 320000000, "limitUsd": …, "ladder": "physical" }`. Nothing changed; no audit row.
3. **The head escalates** (1:10).
   `POST /api/procurement/approvals/1/escalate` (same header) → `200`, `state: escalated`,
   `requiredTier: cfo`. One audit row (entity `approval`, action `escalate`).
4. **The CFO approves** (1:40).
   `POST /api/procurement/approvals/1/approve` with `X-Persona: cfo` and
   `{ "reason": "approved at the May strip" }` → `200`, `state: approved`, `decidedBy: cfo`;
   the contract moves to `approved`. Two audit rows (the contract's, the approval's). The desk,
   as the maker, could not have approved: `403 persona_not_allowed`, "Desk (buyer) cannot
   approve a physical purchase".
5. **The desk executes** (2:10).
   `POST /api/procurement/approvals/1/execute` with `X-Persona: desk` → `200`,
   `state: executed`; the contract is now `open` and counts in the April 2027 coverage cell. Two
   more audit rows. (A hedge would be executed by Treasury, the CFO or the Risk Committee — whichever did not approve it — never the desk.)
6. **The chain** (2:30).
   `GET /api/procurement/audit/verify` → `{ "ok": true, "rows": N, "brokenAt": null, "head":
   "<sha256>" }`. The flow added five rows to the seeded chain (escalate 1, approve 2, execute 2);
   the seed's own submission had written three (create, the contract's submit, the approval's
   submit). The Book page shows "Chain verified".
7. **Policy is not the desk's to change** (2:50).
   `PUT /api/procurement/policy` with `X-Persona: desk` and a policy body → `401
   admin_required`: the UI opens the PIN dialog and replays the request with the admin token.
   With the module switched off in Settings → Modules the same call answers `403 module_disabled`
   before any PIN is asked.

To repeat the flow on a fresh subject: the desk `POST /api/procurement/contracts` a draft, then
`POST /api/procurement/approvals { "subjectType": "contract", "subjectId": "<id>" }`, which
creates and submits in one step, sizes the notional off the stored settles and routes it. Since
Stage 9 the desk can also send a strategy card to committee, the Strategy page's Send to committee
(`POST /api/procurement/approvals/from-recommendation`): one transaction drafts the contract or
call, submits it and records the decision (`STRATEGY.md` §8). The walk-through on the pages, with
the figures of the demo database, is `DEMO.md`.
