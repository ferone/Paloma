# fill:Governance and management in a single-us

## Title
Gap fill #2: Governance in single-user Paloma, with a week-1 design for approvals, DOA limits, personas and an append-only decision log

## Summary
Paloma has no users, roles or approver identity. The repo-wide greps found no users, roles, approvals or actor tables. The only 'role' hits are chat-message roles (user/assistant) and quant 'audit identity' comments. The only access control is a single admin PIN (server/lib/admin.ts). A request carries at most an opaque random token in the X-Admin-Token header. The server keeps it in an in-memory Map of token to last-used time: no name, no role, 30-minute idle expiry, and every token dies on restart.
Most domain writes are not PIN-gated at all, including portfolio transactions, accounts, physical items and imports. requireAdmin guards only config writes: /api/ai/settings, /api/marketdata/schedule, /api/portfolio/settings, /api/settings/secrets/*, /api/settings/general and assistant settings.
The server binds 127.0.0.1 (server/lib/env.ts:33) and CORS accepts only local origins (server/index.ts:16). Any role model added in this deployment is therefore cosmetic by construction.
There is a strong reusable pattern. pf_audit_log (server/db/migrations/010_portfolio.sql:102) holds entity, entity_id, action, before/after JSON and a timestamp. It is written inside the same db.transaction as every ledger change (server/portfolio/repo.ts:101 audit()). No code ever runs UPDATE or DELETE on it, and it is readable at GET /api/portfolio/audit, though no UI uses that today. Its governance gap: no actor column and no tamper protection.
Other append-only tables (never updated or deleted) are databento_pulls and ai_chat_messages. job_runs, ai_reports and ml_runs are updated in place; ai_reports rows can be deleted; quant_reports is wiped on every run. There is no CREATE TRIGGER anywhere in the repo.
Demo seeding (server/portfolio/seed-demo.ts) keeps demo rows apart by tagging notes 'DEMO', not by database. DB_PATH (default data/gold.db, server/db/client.ts:11) is the only way to get a physically separate demo database.
No module on/off mechanism exists. nav.ts and router.tsx are static lists, and routes/index.ts mounts every router unconditionally.
Recommended week-1 design:
- a client-side persona switcher (Desk / Head of Procurement / CFO / Risk Committee) stored in sessionStorage 'gid.persona' and sent as an X-Persona header;
- migration 080_procurement_governance.sql with proc_approvals and proc_audit_log (adding actor_persona, prev_hash and BEFORE UPDATE/DELETE abort triggers);
- a typed transition table in shared/procurement.ts with maker-checker (approver must not be the maker) and a DOA amount matrix;
- the DOA policy stored under settings key 'proc.doaPolicy', with its PUT guarded by requireAdmin via the routes/index.ts pre-registration pattern;
- a modules.procurement settings flag that gates nav and route mounting.
All of this is demo-grade: no authentication. A pilot needs SSO/OIDC, server-side role mapping, persistent sessions, a network binding beyond localhost with TLS, and backups.

## Key numbers
- Migrations in Paloma: 16 files, highest is 074_secrets.sql; 080-089 unused [high] C:\Development Projects\Paloma\server\db\migrations (directory listing); server/db/migrate.ts range comment as of 2026-11-08
- Tables with a user, actor or role column: 0 (the only 'role' column is ai_chat_messages.role user/assistant) [high] server/db/migrations/*.sql grep; 043_ai_chat.sql:7 as of 2026-11-08
- Admin token idle timeout: 30 minutes [high] server/lib/admin.ts TOKEN_IDLE_MS as of 2026-11-08
- PIN lockout: 5 failures in 5 min lock unlocking for 5 min [high] server/lib/admin.ts MAX_FAILS / FAIL_WINDOW_MS as of 2026-11-08
- Server bind address: 127.0.0.1 (HOST env overrides) [high] server/lib/env.ts:33 as of 2026-11-08
- Routes guarded by requireAdmin: 8 config endpoints (3 pre-registered in routes/index.ts plus secrets PUT/DELETE/test-candidate, general PUT, assistant settings PUT); 0 portfolio data writes [high] server/routes/index.ts:30-32; server/settings/router.ts:81,90,105,129; server/ai/assistant/router.ts:78 as of 2026-11-08
- CREATE TRIGGER statements in repo: 0 [high] grep of server/db/migrations as of 2026-11-08
- Illustrative DOA limits (demo defaults): Desk 0; Head of Procurement $5M; CFO $25M; Risk Committee unlimited USD per decision [low] Proposal (estimate, not SMC policy) as of 2026-11-08

## Recommendations
- Frame governance honestly in the demo. A persistent 'Demo persona, not authenticated' chip, like the Modeled chip, beats implying real access control on a localhost app.
- Add migration 080_procurement_governance.sql with proc_approvals and proc_audit_log (actor_persona, reason, before/after/context JSON, prev_hash/row_hash), plus BEFORE UPDATE/DELETE RAISE(ABORT) triggers. These would be the first triggers in the repo. Update the range comment in server/db/migrate.ts.
- Put the typed TRANSITIONS table, Persona enum, DoaPolicy and ProcAuditEntry in shared/procurement.ts. Enforce transitions, DOA routing and maker-checker (approver must not be the maker) in server/procurement/governance.ts inside one db.transaction, never only in the UI.
- Store the DOA matrix as settings key 'proc.doaPolicy' via getSetting/setSetting. Guard PUT /api/proc/policy by pre-registering requireAdmin in server/routes/index.ts, so the existing AdminGate PIN dialog appears with no new UI code. Audit every policy change.
- Send the persona as an X-Persona header through an Axios interceptor installed next to installAdminInterceptors in src/api/client.ts. Store it as sessionStorage 'gid.persona' and mount PersonaPicker beside AssetPicker in src/app/TopBar.tsx.
- Introduce a 'modules.procurement' flag (settings plus GET/PUT /api/settings/modules, PUT behind requireAdmin). It should gate nav.ts, router.tsx and the /api/proc mount, because no module mechanism exists today.
- Run the SMC demo on DB_PATH=data/smc-demo.db and also tag seeded rows source='DEMO'. clear-demo must recreate the DB file, since the audit table will refuse DELETE.
- Snapshot evidence into each approval: forecast/ML run id and metrics, ai_reports id, prompt_hash, model and response hash, plus price as-of. The source tables are mutable or deletable (ai_reports DELETE, quant_reports wiped, ml_runs updated).
- Quick win: expose the existing GET /api/portfolio/audit in a UI timeline. Its components can be reused for the procurement audit trail.
- For a pilot, plan OIDC/SSO against SMC's IdP, server-side role mapping per business unit, persistent sessions, hosting with TLS beyond localhost, an off-box audit hash export and backups. Port CommodityFutures' never-auto-confirm pattern (lib/broker/ib-orders.ts isBenignReply) for any approved hedge that turns into an order.

## Gaps
- SMC's actual delegation-of-authority limits, approval tiers and committee structure are unknown. The DOA amounts are illustrative estimates (low confidence) to be replaced after the interview.
- SMC's identity provider (Azure AD/Entra, Okta, Google, or other) and ERP (SAP or other) are unverified. Pilot SSO and PO integration are therefore described generically.
- I did not confirm that ai_chat_messages has no retention pruning. A grep found no non-test DELETE, prune or retention code, but I did not trace every job.
- I did not inspect every portfolio router write handler in full. The finding that portfolio data writes are not PIN-gated rests on routes/index.ts registering requireAdmin only for PUT /api/portfolio/settings, plus the router.post/put/delete lines carrying no requireAdmin.
- I have not tested whether SQLite triggers and the migration runner work together (e.g. BEGIN...END inside db.exec within a transaction). better-sqlite3 exec should handle it, but this needs a unit test.
- No external web sources were consulted for this gap. All facts come from local repository files as of 2026-11-08.
- CommodityFutures was only grepped for approval and role concepts (none found besides the broker confirm-screen pattern). Its pg persistence layer was not analysed for audit columns beyond file names.

## Reusable
- [copy-code] Same-transaction before/after audit writer — C:\Development Projects\Paloma\server\portfolio\repo.ts (audit() line 101, listAudit() line 107) (Own code): Clone as auditProc() in server/procurement/repo.ts, adding actor_persona, reason, context and hash-chain fields, and call it inside each governance transition's db.transaction.
- [copy-code] requireAdmin pre-registration pattern for config writes — C:\Development Projects\Paloma\server\routes\index.ts lines 30-32 (Own code): Add app.put('/api/proc/policy', requireAdmin) before mounting the proc router. The AdminGate PIN dialog and 401 replay then work automatically.
- [port-pattern] Axios header interceptor plus sessionStorage key pattern — C:\Development Projects\Paloma\src\api\admin.ts (Own code): Write src/api/persona.ts with get/setPersona on sessionStorage 'gid.persona' and an interceptor adding X-Persona. Install it in src/api/client.ts.
- [copy-code] Settings JSON store for policy — C:\Development Projects\Paloma\server\db\repo.ts getSetting/setSetting (lines 11-20) (Own code): Persist DoaPolicy under 'proc.doaPolicy' and the module flag under 'modules.procurement'.
- [port-pattern] Tagged demo seed/clear CLI — C:\Development Projects\Paloma\server\portfolio\seed-demo.ts and package.json scripts portfolio:seed-demo / portfolio:clear-demo (Own code): Mirror it as server/procurement/seed-demo.ts with proc:seed-demo / proc:clear-demo. Run with DB_PATH=data/smc-demo.db; clear by recreating the DB because the audit table rejects DELETE.
- [port-pattern] Soft-reversal status flip instead of delete — C:\Development Projects\Paloma\server\portfolio\repo.ts rollbackBatch (pf_import_batches status committed to rolled_back) (Own code): Use withdrawn/superseded states on proc_approvals instead of deleting rows.
- [port-pattern] Never-auto-confirm human confirmation gate for broker orders — C:\Development Projects\CommodityFutures\lib\broker\ib-orders.ts (isBenignReply empty whitelist, classifyPlaceReply, describeLegs) (Own code): When an approved hedge becomes an order ticket, require an explicit human confirm step that writes a proc_audit_log row. Port the idea; the stacks differ (Next.js vs Express).
- [copy-code] Proposed governance migration DDL — Report section 5.4 (to become server/db/migrations/080_procurement_governance.sql) (Proposal): Copy the DDL into the migration file; add vitest cases using useTestDb() to check that the triggers abort UPDATE/DELETE.

## Report
# Gap fill #2: Governance and management in single-user Paloma

Repository: `C:\Development Projects\Paloma`. I read files only and changed nothing. All facts below come from local files, with line numbers where they matter. The design section (Q5) is a proposal.

---

## 1. Confirming there is no user or role concept

**Searches I ran (case-insensitive):**
- `server/` for `user_id|users|role|roles|actor|approver|approved_by|audit|created_by|updated_by`
- `shared/` for `user_id|userId|roles?|actor|approver|approved_by|audit|created_by|createdBy|persona`
- `src/` for `userId|currentUser|approver|approvedBy|audit|createdBy|persona|actor`

**What the hits actually are:**
- **`role`** only ever means an LLM chat-message role:
  - `server/db/migrations/043_ai_chat.sql:7`: `role TEXT NOT NULL CHECK (role IN ('user','assistant'))`
  - `server/ai/openrouter.ts:22`, `server/ai/assistant/*`, `shared/assistant.ts:14`
  - an AI trade-brief leg "role" in `server/ai/prompts.ts:40` and `shared/ai.ts:51`
  - the macro scorecard "haven/cyclical role" in `server/macro/scorecard.ts:410`
- **`audit`**:
  - the portfolio audit log (`server/portfolio/repo.ts:98-121`, `server/portfolio/router.ts:212`)
  - the comment on `databento_pulls` (`031_marketdata_ingest.sql:3`)
  - quant "audit identity", which is an engine/config version pair, not a person (`server/quant/types/index.ts:120-133`, `server/quant/engine/profiles.ts:80-91`, `server/quant/simulation/types.ts:33`)
  - in `src/`, UI copy only: `LedgerPage.tsx:146` "every change is audit-logged", `ImportWizard.tsx:264`, `FundSetup.tsx:169`
- **Zero hits** for `user_id`, `userId`, `created_by`, `createdBy`, `approver`, `approved_by`, `actor` or `persona` in server, shared or src.

**Migrations.** `server/db/migrations` holds 16 files: 001_core, 010_portfolio, 020_quant, 030_marketdata, 031_marketdata_ingest, 032_contract_holiday_calendar, 040_macro, 041_ai_reports, 042_ai_report_citations, 043_ai_chat, 050_ml, 060_markets, 070_assets, 071_portfolio_assets, 073_cot_positions and 074_secrets.

They define these tables: settings, artifacts, prices_daily, job_runs, pf_accounts, pf_instruments, pf_import_batches, pf_transactions, pf_physical_items, pf_fund_units, pf_nav_snapshots, pf_audit_log, quant_runs, quant_instruments, quant_reports, contracts, contract_bars, databento_pulls, macro_series, cot_reports, ai_reports, ai_chat_messages, ml_runs, ml_predictions, markets_curve_daily, cot_positions and secrets.

The only audit-like columns are timestamps (`created_at`, `updated_at`, `at`, `started_at`, `finished_at`, `applied_at` in `_migrations`). No table has a user, actor, role, approver or session column. There is no `CREATE TRIGGER` in any migration.

**Migration numbering.** `server/db/migrate.ts` reserves ranges in a comment: 001-009 core, 010-019 portfolio, 020-029 quant, 030-039 market data, 040-049 macro/ai, 050-059 ml, 060-069 markets, 070-079 multi-asset. 080-089 is unused, so claiming it means editing that comment.

The runner applies `.sql` files in sorted order, each once and inside a transaction. A file whose first line is `-- migrate:foreign-keys-off` runs with foreign keys off and must pass `foreign_key_check`.

**Conclusion:** there is no user, role, approver or actor anywhere in the schema or code. Governance must be built from scratch, but the persistence patterns to copy already exist.

## 2. What identity a request carries today

**`server/lib/admin.ts` (127 lines):**
- One admin PIN, stored as a salted scrypt hash in `settings` under key `admin.pinHash` (`PIN_KEY`, line 12). `checkPin` uses `timingSafeEqual`.
- Unlocking (`unlock()`) or first-time setup (`setPin()`) returns `issueToken()`: `randomBytes(24).toString('base64url')`, stored in `const tokens = new Map<string, number>()` (line 22). The value is the last-used time in ms.
- `tokenValid()` applies a 30-minute idle timeout (`TOKEN_IDLE_MS`) and slides it on each use.
- Brute-force guard: 5 failures (`MAX_FAILS`) within a 5-minute window (`FAIL_WINDOW_MS`) lock unlocking for 5 minutes.
- Changing the PIN clears every token (`tokens.clear()`). A restart also drops them all, because they live only in memory.
- `tokenOf(req)` reads the `x-admin-token` header. `requireAdmin` returns 401 `{error:'admin_required', pinSet, message}` when the token is invalid.
- `adminStatus()` returns `{pinSet, unlocked, lockedForSec}` (the `AdminStatus` type in `shared/settings.ts:32-37`).

**`src/api/admin.ts`:**
- Keeps the token in `sessionStorage['gid.adminToken']`, with an in-memory fallback.
- An Axios request interceptor adds `X-Admin-Token` to every call.
- A response interceptor catches 401 `admin_required`, opens the PIN prompt once (requests that fail together share the same prompt), stores the new token and replays the request once (`_adminRetried`).
- `src/api/client.ts` installs these interceptors on the single shared `api` instance (`baseURL: '/api'`).

**`src/app/AdminGate.tsx`:** a modal PIN dialog mounted in `AppShell` (`src/app/AppShell.tsx:94`).
- It posts to `/admin/pin` (first run, PIN entered twice) or `/admin/unlock`.
- The copy is about "keys, models, budgets and fund settings". There is no username field.

**Identity carried by a request, exactly:** an optional opaque bearer string. It proves only that someone who knew the one shared PIN unlocked this browser tab in the last 30 idle minutes. It carries no name, role or persona, and nothing that could be written as an actor.

**Network exposure:**
- `server/lib/env.ts:33`: `host: process.env.HOST || '127.0.0.1'`.
- `server/index.ts:16`: CORS allows only requests with no origin or a local origin (`LOCAL_ORIGIN`).
- The admin.ts header comment says it plainly: the PIN "protects against anyone else using this machine, not against the network".

**Which routes are PIN-guarded:**
- Pre-registered in `server/routes/index.ts:30-32`: `PUT /api/ai/settings`, `PUT /api/marketdata/schedule`, `PUT /api/portfolio/settings`.
- In `server/settings/router.ts`:
  - `PUT /secrets/:name` (line 81) and `DELETE /secrets/:name` (line 90)
  - `POST /secrets/:name/test`, only when testing a new candidate key (an inline `requireAdmin` call, line 105)
  - `PUT /general` (line 129)
- `PUT /settings` in `server/ai/assistant/router.ts:78`.

**Not guarded:** every portfolio domain write (`router.post/put/delete` at `server/portfolio/router.ts` lines 104, 117, 124, 133, 176, 184, 193, 217, 227, 238, 271, 289, 310). That covers transactions, accounts, physical items, import commit and rollback. Data writes are open on localhost; only configuration is PIN-gated. Procurement should copy this split:
- policy edits sit behind the PIN;
- workflow actions (submit, approve) stay open but are stamped with a persona.

## 3. Existing append-only and event-log patterns

| Table | File | Schema (key columns) | Updated? | Deleted? | Fit for a decision log |
|---|---|---|---|---|---|
| **pf_audit_log** | `server/db/migrations/010_portfolio.sql:102-111`; writer `server/portfolio/repo.ts:101` `audit()`; reader `listAudit()` :107; `GET /api/portfolio/audit` (`router.ts:212`) | id, entity, entity_id, action CHECK(create/update/delete), before JSON, after JSON, at; index (entity, entity_id) | **Never.** No UPDATE in code | **Never.** No DELETE in code | **Best template.** Written inside the same `db.transaction` as the mutation (e.g. `createTransaction`/`updateTransaction`/`deleteTransaction`, repo.ts ~249-283; `commitBatch`/`rollbackBatch` ~300-330). Missing: actor, reason, hash chain, DB-level immutability. No UI reads it yet. Type: `AuditEntry` in `shared/portfolio.ts:189-197` |
| databento_pulls | `031_marketdata_ingest.sql:5-17` | id, job_run_id, root, schema, start, end, estimated_cost, records, rows_written, created_at | Never | Never | Append-only cost ledger: a good precedent for an "every paid action logged" pattern |
| ai_chat_messages | `043_ai_chat.sql:4-17`; `server/ai/assistant/repo.ts:19` | id, session_id, role, content, route, context_json, model, tokens, cost_usd, created_at | Never | No DELETE found outside tests | Append-only. Precedent for storing the context JSON sent to the AI with each decision |
| job_runs | `001_core.sql:31-39`; `server/db/repo.ts:84-101` `startJob()` | id, name, state CHECK(running/succeeded/failed), started_at, finished_at, message, detail | **Yes** (`UPDATE job_runs SET state…`, repo.ts:90) | No | Mutable lifecycle record. Use it for procurement jobs (forecast runs), not for the decision log |
| ai_reports | `041_ai_reports.sql`, `042` adds citations | kind, metal, model, prompt_hash, request, response, sources, context, status, cost_usd, … | **Yes** (`server/ai/repo.ts:107,131,162`) | **Yes** (`DELETE FROM ai_reports WHERE id = ?`, ai/repo.ts:157) | Not immutable. The procurement AI "window check" brief must be **snapshotted** into the audit row (prompt_hash, model, response hash), because the source row can be deleted |
| ml_runs / ml_predictions | `050_ml.sql` | runs: params, metrics, validation_status, auc, permutation_p…; predictions: run_id FK ON DELETE CASCADE | runs: **yes** (`server/ml/repo.ts:131,137,146`) | predictions cascade if a run is deleted | Snapshot the run id and metrics into the decision record |
| quant_runs / quant_reports | `020_quant.sql` | quant_reports keyed by name | — | **quant_reports wiped wholesale** (`server/quant/store.ts:44`) | Not usable as history. Snapshot what you need |
| pf_transactions | `010_portfolio.sql:32-52` | trade fields plus created_at/updated_at, import_batch | **Yes** (repo.ts:265) | **Yes** (repo.ts:280, 324) | Mutable ledger; changes are reconstructed through pf_audit_log |
| pf_import_batches | `010_portfolio.sql:23-30` | status committed/rolled_back, rolled_back_at | Yes (status flip, repo.ts:327) | No | Soft-reversal pattern (a status flip rather than a delete). Reuse it for "withdrawn" and "superseded" approvals |
| settings | `001_core.sql:3-6`; `getSetting/setSetting` in `server/db/repo.ts:11-20` | key, value JSON | Upserted | — | Home for the DOA policy JSON, like `portfolio.settings`. Note `updatePortfolioSettings` writes `audit('settings', …)` (portfolio/repo.ts:521), a precedent for auditing policy edits |

**Takeaway.** "Append-only" in Paloma is a code convention, not something the database enforces. SQLite has no GRANT or REVOKE, and no triggers exist today. To say "immutable" honestly in front of a CFO, `proc_audit_log` needs:
- `BEFORE UPDATE` and `BEFORE DELETE` triggers that `RAISE(ABORT, …)`;
- optionally a SHA-256 `prev_hash`/`row_hash` chain, so tampering through a raw SQLite editor at least becomes detectable.

## 4. How demo data is seeded and isolated

- `package.json:35-36`: `"portfolio:seed-demo": "tsx server/portfolio/seed-demo.ts"` and `"portfolio:clear-demo": "tsx server/portfolio/seed-demo.ts --clear"`.
- `server/portfolio/seed-demo.ts` writes a multi-year gold/silver ledger through the normal repo functions: `repo.createAccount`, `repo.createTransaction`, `repo.createPhysical`. Every row is therefore also audit-logged.
- Trade prices are real Yahoo closes from `loadPrices(symbols,'2021-12-20',{force:true})`. Seeding fails if any symbol is missing.
- **Isolation is by tagging, not by database:**
  - `TAG = 'DEMO'`; notes look like `DEMO · <text>`; demo accounts have `notes = 'DEMO'`.
  - `clearDemo()` deletes rows `WHERE notes LIKE 'DEMO%' OR notes LIKE '%· DEMO'`.
  - It keeps any account that non-demo rows still reference.
  - `seedDemo()` refuses to run if DEMO rows already exist.
  - The CLI then forces a NAV recompute through `getComputed({force:true})`.
- **DB_PATH:** `server/db/client.ts:11` `dbPath()` resolves `process.env.DB_PATH || 'data/gold.db'`. One process-wide better-sqlite3 connection runs in WAL mode with `foreign_keys = ON` and runs migrations on first `getDb()`. `useTestDb()` swaps in an in-memory DB for tests. `server/quant/cli.ts:4` also honours DB_PATH. The seed script does not set DB_PATH, so by default it writes into the live `data/gold.db`.
- **Caveat:** `clearDemo` removes ledger rows but **leaves their pf_audit_log rows** (deletes are themselves audited). So demo cleanup is visible in the audit trail. That is fine for honesty, and another argument for a separate database.

**Recommendation for the SMC demo:**
- Run it on a dedicated file: `DB_PATH=data/smc-demo.db` for both `npm run dev`/server and the seed script. The gold fund ledger is never touched, and the CFO never sees a gold NAV.
- **Also** tag every seeded procurement row (`source='DEMO'` or `notes LIKE 'DEMO%'`), as defence in depth if someone seeds into the wrong database.
- Provide `proc:seed-demo` / `proc:clear-demo` npm scripts that mirror the portfolio pair.

## 5. Proposed week-1 design (minimal, follows existing patterns)

### 5.1 Principles
- **Honest framing.** A persona is a *client-asserted label*, the governance equivalent of the "Modeled" chip that `.impeccable.md` requires on modeled figures. Show a persistent "Demo persona · not authenticated" chip next to the switcher.
- **Writes and approval rules live on the server.** The UI only hides buttons; the service layer enforces the transitions, DOA limits and maker-checker.
- **Reuse the code's own conventions:**
  - each domain owns its router;
  - config writes are gated by pre-registered `requireAdmin` in `routes/index.ts`;
  - before/after JSON is written in the same transaction;
  - tables carry a domain prefix (`proc_`, like `pf_`);
  - shared types and zod schemas live in `shared/`;
  - client storage keys are prefixed `gid.`.

### 5.2 Personas and the DOA matrix (demo defaults; amounts are illustrative estimates to tune with SMC)

| Persona | Can do | DOA limit (USD, per decision; illustrative, low confidence) |
|---|---|---|
| Desk (buyer / maker) | draft and submit purchase or hedge proposals; attach the AI window check; cannot approve | 0 |
| Head of Procurement | approve or reject Desk submissions within limit; escalate | up to 5,000,000 |
| CFO | approve within limit; escalate to Committee | up to 25,000,000 |
| Risk Committee | final approval above CFO limit; can veto any hedge breaching coverage or VaR policy | unlimited (policy-bound) |

Rules enforced in the service:
1. **Maker-checker:** the approver's persona must differ from the submitter's (`approver ≠ maker`).
2. **Amount routing:** the required approver tier is the lowest persona whose limit is at least the notional.
3. **Policy breach routing:** if a proposal pushes coverage outside the policy band (e.g. more than 80% of the next 3 months), it routes to Risk Committee regardless of amount.
4. **Separation of duties:** Desk cannot edit policy. Policy edits need the admin PIN (`requireAdmin`), standing in for "Treasury/Risk owns policy".

In a single-user localhost app, rule 1 is all a demo can show. It becomes a real control only with authentication.

### 5.3 State machine (typed transition table in `shared/procurement.ts`)

States: `draft → submitted → (approved | rejected | escalated) → executed`, plus `withdrawn` and `superseded`. The last two are status flips, mirroring `pf_import_batches.status`.

```ts
export type ProcState = 'draft'|'submitted'|'escalated'|'approved'|'rejected'|'withdrawn'|'executed'|'superseded'
export type Persona = 'desk'|'head_procurement'|'cfo'|'risk_committee'
export type ProcAction = 'submit'|'approve'|'reject'|'escalate'|'withdraw'|'execute'|'supersede'
export interface Transition { action: ProcAction; to: ProcState; personas: Persona[]; requiresWithinLimit?: boolean; requiresNotMaker?: boolean }
export const TRANSITIONS: Record<ProcState, Transition[]> = {
  draft:     [{ action:'submit', to:'submitted', personas:['desk'] }, { action:'withdraw', to:'withdrawn', personas:['desk'] }],
  submitted: [{ action:'approve', to:'approved', personas:['head_procurement','cfo','risk_committee'], requiresWithinLimit:true, requiresNotMaker:true },
              { action:'reject', to:'rejected', personas:['head_procurement','cfo','risk_committee'], requiresNotMaker:true },
              { action:'escalate', to:'escalated', personas:['head_procurement','cfo'] },
              { action:'withdraw', to:'withdrawn', personas:['desk'] }],
  escalated: [/* same approve/reject with higher tier */],
  approved:  [{ action:'execute', to:'executed', personas:['desk'] }, { action:'supersede', to:'superseded', personas:['head_procurement','cfo'] }],
  rejected: [], withdrawn: [], executed: [], superseded: [],
}
export interface DoaPolicy { version: number; limitsUsd: Record<Persona, number>; coverageBand: { horizonMonths: number; minPct: number; maxPct: number }[]; updatedAt: string }
export interface ProcAuditEntry { id: number; entity: string; entityId: string; action: ProcAction | 'create' | 'policy_update'; actorPersona: Persona | 'admin'; reason: string | null; before: unknown; after: unknown; context: unknown; at: string; prevHash: string | null; rowHash: string }
```
`ProcAuditEntry` deliberately mirrors `AuditEntry` (`shared/portfolio.ts:189`) and adds the actor, reason, context and hash fields.

### 5.4 Migration `server/db/migrations/080_procurement_governance.sql` (new; 080-089 reserved for procurement)

```sql
CREATE TABLE proc_approvals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_type   TEXT NOT NULL CHECK (subject_type IN ('purchase','hedge','budget','supplier_award','policy_exception')),
  subject_id     TEXT NOT NULL,
  commodity      TEXT NOT NULL,
  notional_usd   REAL NOT NULL CHECK (notional_usd >= 0),
  volume_mt      REAL,
  window_start   TEXT, window_end TEXT,
  state          TEXT NOT NULL CHECK (state IN ('draft','submitted','escalated','approved','rejected','withdrawn','executed','superseded')),
  required_tier  TEXT NOT NULL,
  maker_persona  TEXT NOT NULL,
  decided_by     TEXT,
  decision_note  TEXT,
  policy_version INTEGER NOT NULL,
  evidence       TEXT NOT NULL DEFAULT '{}',   -- JSON snapshot: forecast run id+metrics, ai_report id+prompt_hash+response hash, prices as-of
  source         TEXT NOT NULL DEFAULT 'live' CHECK (source IN ('live','DEMO')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_proc_approvals_state ON proc_approvals (state, commodity);

CREATE TABLE proc_audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entity        TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  action        TEXT NOT NULL,
  actor_persona TEXT NOT NULL,
  actor_note    TEXT,              -- free-text name typed in demo; IdP subject in pilot
  reason        TEXT,
  before        TEXT, after TEXT, context TEXT,
  at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  prev_hash     TEXT,
  row_hash      TEXT NOT NULL
);
CREATE INDEX idx_proc_audit_entity ON proc_audit_log (entity, entity_id);
CREATE TRIGGER proc_audit_no_update BEFORE UPDATE ON proc_audit_log BEGIN SELECT RAISE(ABORT, 'proc_audit_log is append-only'); END;
CREATE TRIGGER proc_audit_no_delete BEFORE DELETE ON proc_audit_log BEGIN SELECT RAISE(ABORT, 'proc_audit_log is append-only'); END;
```
Hash: `row_hash = sha256(prev_hash || canonical JSON of the row)`, computed in TypeScript inside the same `db.transaction` (better-sqlite3 transactions are synchronous, so ordering is safe). Add a `verifyChain()` endpoint and show a "Chain verified" badge.

Limits to state openly:
- The triggers stop application bugs and casual edits. Anyone with the file can still drop the triggers.
- The hash chain makes that tampering detectable, not impossible.
- For a pilot, export the chain head daily to an external store.

### 5.5 Server wiring
- `server/procurement/governance.ts` (new): `transition(id, action, persona, reason)`.
  - Loads the row, finds the `Transition`, checks persona, DOA (`getSetting('proc.doaPolicy', DEFAULT_DOA)`) and maker-checker.
  - Updates `proc_approvals` and appends to `proc_audit_log` in one `db.transaction`.
  - Returns 409 `{error:'invalid_transition'}`, 403 `{error:'doa_exceeded', requiredTier}` or 403 `{error:'maker_checker'}`.
- `server/procurement/repo.ts` (new): `auditProc()`, modelled on `server/portfolio/repo.ts:101` `audit()`, plus `listProcAudit()` and `verifyChain()`.
- `server/procurement/router.ts` (new):
  - `GET/POST /approvals`, `POST /approvals/:id/:action`, `GET /audit`, `GET /audit/verify`, `GET/PUT /policy`, `GET /persona`.
  - Reads the `x-persona` header (validated by zod against the `Persona` enum). A missing header defaults to `desk`.
- `server/routes/index.ts`:
  - pre-register `app.put('/api/proc/policy', requireAdmin)` next to lines 30-32, so the proc router and its tests stay unaware of the PIN (the stated convention);
  - mount `app.use('/api/proc', procRouter)` only when `getSetting('modules.procurement', false)` is true (or an env `MODULES=procurement`). Today every router mounts unconditionally and there is **no module flag anywhere**.
- `server/db/migrate.ts`: add `080-089 procurement` to the range comment.
- The policy PUT also writes a `proc_audit_log` row with `actor_persona='admin'` and before/after. Precedent: `audit('settings', …)` in portfolio/repo.ts:521.
- `server/procurement/seed-demo.ts` plus `package.json` scripts `proc:seed-demo` and `proc:clear-demo`:
  - seed about 6-10 approvals across states, with matching audit rows, `source='DEMO'`;
  - run with `DB_PATH=data/smc-demo.db`.
  - Because the audit table rejects DELETE, clear-demo must drop and recreate the database file rather than delete rows. That is one more reason for a separate DB_PATH.

### 5.6 Client wiring
- `src/api/persona.ts` (new):
  - `getPersona()`/`setPersona()` on `sessionStorage['gid.persona']`, following `src/api/admin.ts`'s `gid.adminToken` pattern (or localStorage like `gid.asset`/`gid.theme` if it should survive tabs);
  - `installPersonaInterceptor(api)` adds the `X-Persona` header.
- `src/api/client.ts`: call `installPersonaInterceptor(api)` next to `installAdminInterceptors(api)`.
- `src/store/settings-context.tsx`: add `persona` and `setPersona`, mirroring `asset`/`setAsset`.
- `src/app/PersonaPicker.tsx` (new), mounted in `src/app/TopBar.tsx` beside `<AssetPicker />`:
  - shows only when the procurement module is on;
  - always renders a "Demo persona" chip.
- `src/app/nav.ts`: add a "Procurement" group (Cockpit, Approvals, Audit trail, Policy), filtered by the module flag from a `GET /api/settings/modules` call.
- `src/app/router.tsx`: spread `procurementRoutes` behind the same flag.
- `src/features/procurement/` (new):
  - `pages/ApprovalsPage.tsx`: queue filtered by the active persona's tier, with Approve/Reject/Escalate buttons only when `TRANSITIONS` allows them;
  - `pages/AuditTrailPage.tsx`: timeline with before/after diff, actor chip and chain-verified badge;
  - `pages/PolicyPage.tsx`: DOA matrix editor that triggers the existing AdminGate PIN dialog on save via the 401 interceptor, with no new code path.
- Optional quick win: surface the existing `GET /api/portfolio/audit` in Portfolio. It has no UI consumer today.

### 5.7 Tests (vitest, `useTestDb()` from `server/db/client.ts`)
- maker-checker: Desk submits, then Desk approves, gives 403.
- DOA: Head approves a $12M purchase, gives 403 `doa_exceeded` with `requiredTier: 'cfo'`.
- Invalid transition: approving an `executed` row gives 409.
- Raw `UPDATE proc_audit_log` throws "append-only".
- `verifyChain()` detects a forged row inserted with a bad hash.
- `PUT /api/proc/policy` without a token gives 401 `admin_required` (mount routes as in `routes/index.ts`).

### 5.8 Demo script for the CFO (about 3 minutes)
1. As Desk, propose "Buy 60kt US No.2 yellow corn, Mar-May shipment, $14.2M notional". Attach the AI window-alignment brief and forecast evidence.
2. Switch to Head of Procurement. Approve is disabled with "Exceeds your $5M DOA; requires CFO". Click Escalate.
3. Switch to CFO. Approve with a note.
4. Open the Audit trail: three rows with actor, before/after, the evidence snapshot and "Chain verified".
5. Try to edit the DOA as Desk: the PIN dialog appears. Say plainly: "In pilot this is your Azure AD/SSO group, not a PIN."

### 5.9 Demo-grade vs pilot

| Capability | Week-1 demo (what it really is) | Needed for pilot |
|---|---|---|
| Identity | Client-asserted persona header; anyone can switch | OIDC/SSO login against SMC's identity provider (unverified which one); server-side session; `sub`/email stored as actor |
| Roles | Hard-coded persona enum | Role = IdP group mapping held on the server; per-business-unit scope (Brewery, B-MEG, Magnolia, Mills) |
| Admin / policy | One shared PIN, in-memory tokens lost on restart | Named policy owners; dual-control policy changes (an approval on the policy itself) |
| Maker-checker | Compares persona labels | Compares authenticated user ids; blocks the same person holding two roles |
| Audit immutability | Triggers plus hash chain in local SQLite | Daily export of the chain head off-box (WORM/object-lock storage); DB backups; retention policy |
| Network | 127.0.0.1 only, local-origin CORS | Hosted deployment, TLS, reverse proxy, rate limits; Postgres (CommodityFutures already has pg migrations in `lib/persistence/pg/migrations/`) |
| Execution link | None (an approval is the end state; "executed" is a manual flag) | ERP/PO integration (SAP or other; unverified); broker orders only after approval, with a never-auto-confirm pattern |
| Evidence | JSON snapshot of AI and ML outputs at decision time | Same, plus signed model version and data-as-of lineage |

### 5.10 Reusable pattern from CommodityFutures
`C:\Development Projects\CommodityFutures\lib\broker\ib-orders.ts` (around lines 121-164):
- `isBenignReply` has an intentionally empty whitelist, so every broker confirmation is shown to a human and never auto-confirmed.
- `classifyPlaceReply` distinguishes confirmation, submitted and unknown replies.
- `describeLegs` builds the human confirm screen.

Port the idea, not the code (different stack): an "approved" hedge produces an order ticket that still needs an explicit human confirm, and that confirm writes a `proc_audit_log` row. CommodityFutures has no user, role or approval model of its own (a grep found none).

### 5.11 Full file list
New files:
- `server/db/migrations/080_procurement_governance.sql`
- `shared/procurement.ts`
- `server/procurement/{governance.ts, repo.ts, router.ts, seed-demo.ts, governance.test.ts}`
- `src/api/persona.ts`
- `src/app/PersonaPicker.tsx`
- `src/features/procurement/{routes.tsx, pages/ApprovalsPage.tsx, pages/AuditTrailPage.tsx, pages/PolicyPage.tsx}`
- `docs/procurement/governance.md`, the user-facing guide the brief asked for

Files to edit:
- `server/db/migrate.ts`: range comment
- `server/routes/index.ts`: requireAdmin pre-registration plus conditional mount
- `server/settings/router.ts`: GET/PUT `modules` (PUT behind requireAdmin)
- `shared/settings.ts`: `ModuleFlags` type
- `src/api/client.ts`
- `src/store/settings-context.tsx`
- `src/app/TopBar.tsx`
- `src/app/nav.ts`
- `src/app/router.tsx`
- `package.json`: proc:seed-demo / proc:clear-demo scripts


## Sources
- Paloma admin PIN and token guard — C:\Development Projects\Paloma\server\lib\admin.ts (2026-11-08)
- Client admin token storage and 401 replay interceptor — C:\Development Projects\Paloma\src\api\admin.ts (2026-11-08)
- AdminGate PIN dialog — C:\Development Projects\Paloma\src\app\AdminGate.tsx (2026-11-08)
- Route mounting and requireAdmin pre-registration (lines 30-32) — C:\Development Projects\Paloma\server\routes\index.ts (2026-11-08)
- Settings and secrets router with requireAdmin (lines 81, 90, 105, 129) — C:\Development Projects\Paloma\server\settings\router.ts (2026-11-08)
- Migration runner and reserved ranges — C:\Development Projects\Paloma\server\db\migrate.ts (2026-11-08)
- DB client, DB_PATH, useTestDb — C:\Development Projects\Paloma\server\db\client.ts (2026-11-08)
- getSetting/setSetting and startJob (job_runs UPDATE at line 90) — C:\Development Projects\Paloma\server\db\repo.ts (2026-11-08)
- Core schema: settings, artifacts, job_runs — C:\Development Projects\Paloma\server\db\migrations\001_core.sql (2026-11-08)
- Portfolio schema incl. pf_audit_log (line 102) — C:\Development Projects\Paloma\server\db\migrations\010_portfolio.sql (2026-11-08)
- Portfolio repo: audit(), listAudit(), transactional writes — C:\Development Projects\Paloma\server\portfolio\repo.ts (2026-11-08)
- Portfolio router: GET /audit (line 212), unguarded writes — C:\Development Projects\Paloma\server\portfolio\router.ts (2026-11-08)
- AuditEntry type (lines 189-197) — C:\Development Projects\Paloma\shared\portfolio.ts (2026-11-08)
- Demo ledger seeding (DEMO tag isolation) — C:\Development Projects\Paloma\server\portfolio\seed-demo.ts (2026-11-08)
- databento_pulls append-only ledger — C:\Development Projects\Paloma\server\db\migrations\031_marketdata_ingest.sql (2026-11-08)
- ai_reports schema; mutated and deleted in server/ai/repo.ts:107,131,157,162 — C:\Development Projects\Paloma\server\db\migrations\041_ai_reports.sql (2026-11-08)
- ai_chat_messages schema — C:\Development Projects\Paloma\server\db\migrations\043_ai_chat.sql (2026-11-08)
- ml_runs/ml_predictions schema; ml_runs updated in server/ml/repo.ts:131-146 — C:\Development Projects\Paloma\server\db\migrations\050_ml.sql (2026-11-08)
- quant_reports wiped wholesale (line 44) — C:\Development Projects\Paloma\server\quant\store.ts (2026-11-08)
- Server bind host default 127.0.0.1 (line 33) — C:\Development Projects\Paloma\server\lib\env.ts (2026-11-08)
- TopBar (AssetPicker insertion point) — C:\Development Projects\Paloma\src\app\TopBar.tsx (2026-11-08)
- Static nav (no module flags) — C:\Development Projects\Paloma\src\app\nav.ts (2026-11-08)
- Client settings context (gid.asset localStorage pattern) — C:\Development Projects\Paloma\src\store\settings-context.tsx (2026-11-08)
- CommodityFutures never-auto-confirm broker pattern — C:\Development Projects\CommodityFutures\lib\broker\ib-orders.ts (2026-11-08)
