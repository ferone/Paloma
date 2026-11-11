import { Fragment, useState, type FormEvent } from 'react'
import {
  BUSINESS_UNITS,
  BUSINESS_UNIT_IDS,
  PERSONAS,
  PERSONA_LABEL,
  PROC_COMMODITIES,
  PROC_COMMODITY_IDS,
  isMonth,
  isProcCommodity,
  usdEquivalent,
  type ApprovalLadder,
  type BusinessUnitId,
  type Persona,
  type ProcCommodityId,
} from '@shared/procurement'
import type { PolicyView } from '@shared/procurement-views'
import { useModules } from '../../store/modules-context'
import { Button, Chip, ErrorNote, Field, Input, NotConfiguredState, Panel, PanelSkeleton, Select, isNotConfigured } from '../../ui'
import { fmtDate, fmtNum, fmtUsdCompact } from '../../design/format'
import { procErrorMessage, useBuildBudgetsFromStrip, usePolicy, useSavePlan, useSavePolicy } from '../procurement/api'
import { LADDERS, RULES, ceilingLabel, ceilingLines, draftOf, isDirty, isPolicyView, limitLabel, policyOf, type PolicyDraft } from './procurement-policy'

// Settings → Procurement policy: the two delegation-of-authority ladders in pesos with their USD
// equivalent at the budget rate, the hedge ceilings per line with their basis, the hard rules,
// and two mini-forms (budgets from the strip, plan volumes). Every write is an admin-PIN endpoint:
// the 401 interceptor opens the AdminGate and replays, so the forms only show the refusal when
// the PIN is cancelled. The form is keyed by the policy version, so a save (a new version) remounts
// it on the stored values instead of syncing state in an effect; the save status lives in the
// parent and survives that remount. The budget rate is modeled by contract (12M forward-strip
// average), so the panel carries the Modeled chip in its provenance and beside the rate; the
// Settings page has no DerivationProvider, so a chip rather than a ModeledFigure button is the
// honest form here. A 200 body that is not a policy view is shown as a refusal, never handed to
// the form (a shape guard: the endpoint answers nothing else today).

export function ProcurementPolicyPanel() {
  const { isEnabled } = useModules()
  if (!isEnabled('procurement')) return null
  return <PolicyPanel />
}

/** A 200 body that is not a policy view: its message when it carries one, else a fixed sentence. */
const bodyMessage = (body: unknown): string => {
  const m = (body as { message?: unknown } | null)?.message
  return typeof m === 'string' && m ? m : 'The server answered without a policy'
}

function PolicyPanel() {
  const policy = usePolicy()
  const save = useSavePolicy()
  const served = policy.data
  const v = isPolicyView(served) ? served : null
  return (
    <Panel
      title="Procurement policy"
      eyebrow="Commodity Procurement"
      className="lg:col-span-2"
      provenance={v ? { source: `proc_policy_versions · v${v.version} set ${fmtDate(v.setAt)} by ${v.setBy}`, modeled: v.fxRate != null, note: v.note ?? undefined } : undefined}
    >
      <p className="mb-4 text-sm leading-relaxed text-muted">
        Policy edits need the admin PIN; approvals use the demo persona. Limits and bands are illustrative demo values, not the client’s policy, until calibrated
        with its treasury.
      </p>
      {policy.isLoading ? (
        <PanelSkeleton rows={6} />
      ) : policy.error ? (
        <ErrorNote error={new Error(procErrorMessage(policy.error))} onRetry={() => policy.refetch()} />
      ) : v ? (
        <PolicyForm key={v.version} view={v} pending={save.isPending} onSave={(body) => save.mutate(body)} />
      ) : served == null ? null : isNotConfigured(served) ? (
        <NotConfiguredState info={served} />
      ) : (
        <ErrorNote error={new Error(bodyMessage(served))} onRetry={() => policy.refetch()} />
      )}
      {save.error != null && <ErrorNote error={new Error(procErrorMessage(save.error))} />}
      {save.isSuccess && save.data && <p className="mt-2 text-xs text-pos-text">Saved as policy v{save.data.version}</p>}
      <Panel.Divider />
      <div className="grid gap-6 md:grid-cols-2">
        <BudgetsFromStripForm />
        <PlanVolumesForm />
      </div>
    </Panel>
  )
}

/** USD column of a limit draft: unlimited / no authority / the equivalent at the budget rate. */
function usdText(limit: string, fxRate: number | null): string {
  const t = limit.trim()
  if (t === '') return 'unlimited'
  const n = Number(t)
  if (!Number.isFinite(n)) return '—'
  if (n === 0) return 'no authority'
  return fmtUsdCompact(usdEquivalent(n, fxRate))
}

function PolicyForm({ view, pending, onSave }: { view: PolicyView; pending: boolean; onSave: (body: { policy: PolicyView['policy']; note?: string }) => void }) {
  const [draft, setDraft] = useState<PolicyDraft>(() => draftOf(view.policy))
  const [error, setError] = useState<string | null>(null)
  const dirty = isDirty(view.policy, draft)
  const fx = view.fxRate
  const lines = ceilingLines(view.policy)

  const setLimit = (ladder: ApprovalLadder, persona: Persona, value: string) => setDraft((d) => ({ ...d, limits: { ...d.limits, [ladder]: { ...d.limits[ladder], [persona]: value } } }))
  const setCeiling = (line: ProcCommodityId, value: string) => setDraft((d) => ({ ...d, ceilings: { ...d.ceilings, [line]: value } }))

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!dirty) return
    const r = policyOf(view.policy, draft)
    if (!r.ok) {
      setError(r.error)
      return
    }
    setError(null)
    const note = draft.note.trim()
    onSave(note ? { policy: r.policy, note } : { policy: r.policy })
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <section>
        <h3 className="label mb-1">Delegation of authority</h3>
        <p className="mb-2 text-xs leading-relaxed text-muted">
          Peso limits per persona and ladder; empty = unlimited, 0 = no authority on that ladder. USD equivalents at{' '}
          {fx != null ? (
            <>
              <span className="num text-foreground">{fmtNum(fx, 2)} ₱/$</span> <Chip tone="modeled">Modeled</Chip> ({view.fxSource})
            </>
          ) : (
            <>no stored USD/PHP rate — {view.fxSource}</>
          )}
          . A policy breach routes to {PERSONA_LABEL[view.policy.doa.breachRoutesTo]} whatever the size.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Delegation-of-authority limits</caption>
            <thead>
              <tr className="label text-left">
                <th scope="col" className="py-1 pr-3 font-medium">
                  Persona
                </th>
                {LADDERS.map((l) => (
                  <Fragment key={l}>
                    <th scope="col" className="py-1 pr-3 font-medium">
                      {l === 'physical' ? 'Physical ₱' : 'Derivative & FX ₱'}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      ≈ US$
                    </th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {PERSONAS.map((p) => (
                <tr key={p}>
                  <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-normal text-foreground">
                    {PERSONA_LABEL[p]}
                  </th>
                  {LADDERS.map((l) => (
                    <Fragment key={l}>
                      <td className="py-1.5 pr-3">
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          className="max-w-36"
                          aria-label={limitLabel(l, p)}
                          placeholder="unlimited"
                          value={draft.limits[l][p]}
                          onChange={(e) => setLimit(l, p, e.target.value)}
                          disabled={pending}
                        />
                      </td>
                      <td className="num whitespace-nowrap py-1.5 pr-3 text-right text-muted">{usdText(draft.limits[l][p], fx)}</td>
                    </Fragment>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3 className="label mb-1">Hedge ceilings</h3>
        <p className="mb-1 text-xs leading-relaxed text-muted">Share of a line’s requirement that may be hedged. A disclosed ceiling counts physical forwards too; the engine measures the derivative share.</p>
        {lines.length === 0 ? (
          <p className="text-xs text-muted">No hedge ceiling is set for any line.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {lines.map((line) => {
              const c = view.policy.hedgeCeilingPct[line]!
              return (
                <li key={line} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                  <span className="w-36 text-sm text-foreground">{PROC_COMMODITIES[line].label}</span>
                  <span className="flex items-center gap-1.5">
                    <Input type="number" min={0} max={100} step="any" className="max-w-20" aria-label={ceilingLabel(line)} value={draft.ceilings[line] ?? ''} onChange={(e) => setCeiling(line, e.target.value)} disabled={pending} />
                    <span className="text-xs text-muted">%</span>
                  </span>
                  {c.basis === 'disclosed' ? (
                    <Chip tone="neutral" title={c.source}>
                      Hedge ceiling (disclosed)
                    </Chip>
                  ) : (
                    <Chip tone="modeled" title={c.source}>
                      Proposal
                    </Chip>
                  )}
                  {c.includesPhysicalForwards && <span className="text-2xs text-muted">includes physical forwards</span>}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="label mb-1">Hard rules</h3>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          <Chip tone="neutral" title="Price-protected cover never exceeds the P10 (low-case) volume; never overridable">
            P10 cap · always on
          </Chip>
          <span>Bands per price basis are edited with the policy file for now.</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {RULES.map((r) => (
            <Field key={r.key} label={r.label} hint={r.hint}>
              <Input type="number" step={r.integer ? 1 : 'any'} min={0} aria-label={r.label} value={draft.rules[r.key]} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, [r.key]: e.target.value } }))} disabled={pending} />
            </Field>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Version note" className="w-72 max-w-full">
          <Input maxLength={300} value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} placeholder="Why this version" disabled={pending} />
        </Field>
        <Button type="submit" size="sm" variant="primary" disabled={!dirty || pending}>
          {pending ? 'Saving…' : 'Save policy'}
        </Button>
        <span className="pb-2 text-2xs text-muted">Appends policy v{view.version + 1}; approvals reference the version they were decided under.</span>
      </div>
      {error && <ErrorNote error={new Error(error)} />}
    </form>
  )
}

function BudgetsFromStripForm() {
  const build = useBuildBudgetsFromStrip()
  const [fy, setFy] = useState(() => String(new Date().getFullYear() + 1))
  const year = Number(fy)
  const valid = Number.isInteger(year) && year >= 2020 && year <= 2040

  function submit(e: FormEvent) {
    e.preventDefault()
    if (valid) build.mutate({ fiscalYear: year })
  }

  const r = build.data
  return (
    <form onSubmit={submit}>
      <h3 className="label mb-1">Budgets from the strip</h3>
      <p className="mb-2 text-xs leading-relaxed text-muted">
        Prices every line and month of the fiscal year off the futures strip at its reference origin: budget USD/t is the DDP mill cost, PHP/t the effective cost at the month’s
        forward. Written as the year’s next version; months already past are never backdated.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Fiscal year" className="w-32">
          <Input type="number" min={2020} max={2040} step={1} value={fy} onChange={(e) => setFy(e.target.value)} disabled={build.isPending} />
        </Field>
        <Button type="submit" size="sm" disabled={!valid || build.isPending}>
          {build.isPending ? 'Building…' : 'Build budgets'}
        </Button>
      </div>
      {build.error != null && <ErrorNote error={new Error(procErrorMessage(build.error))} />}
      {r && (
        <div className="mt-2 text-xs leading-relaxed text-muted">
          <p className="text-foreground">
            {r.rows.length > 0 ? (
              <>
                Built <span className="num">{fmtNum(r.rows.length, 0)}</span> budget rows for FY{r.rows[0].fiscalYear} v{r.rows[0].version}.
              </>
            ) : (
              'Nothing built: every line was skipped.'
            )}
          </p>
          {r.skipped.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {r.skipped.map((s) => (
                <li key={`${s.commodity}-${s.reason}`}>
                  {PROC_COMMODITIES[s.commodity].label}: {fmtNum(s.months.length, 0)} {s.months.length === 1 ? 'month' : 'months'} skipped — {s.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  )
}

function PlanVolumesForm() {
  const savePlan = useSavePlan()
  const [line, setLine] = useState<ProcCommodityId>('corn')
  const [bu, setBu] = useState<BusinessUnitId>('bmeg')
  const [month, setMonth] = useState('')
  const [p50, setP50] = useState('')
  const buyers = BUSINESS_UNITS.filter((b) => b.buys.includes(line))
  const entity = buyers.some((b) => b.id === bu) ? bu : buyers[0]?.id
  const tonnes = Number(p50)
  const valid = entity != null && isMonth(month) && p50.trim() !== '' && Number.isFinite(tonnes) && tonnes > 0

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || entity == null) return
    savePlan.mutate({ entries: [{ entityId: entity, commodity: line, month, p50: tonnes }], scenario: 'base' })
  }

  return (
    <form onSubmit={submit}>
      <h3 className="label mb-1">Plan volumes</h3>
      <p className="mb-2 text-xs leading-relaxed text-muted">A client plan figure for one business unit, line and month. It replaces the modeled prior for that month; every forecast and risk figure recomputes.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Line">
          <Select
            value={line}
            onChange={(e) => {
              if (isProcCommodity(e.target.value)) setLine(e.target.value)
            }}
            disabled={savePlan.isPending}
          >
            {PROC_COMMODITY_IDS.map((c) => (
              <option key={c} value={c}>
                {PROC_COMMODITIES[c].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Business unit">
          <Select
            value={entity ?? ''}
            onChange={(e) => {
              const v = e.target.value
              if ((BUSINESS_UNIT_IDS as readonly string[]).includes(v)) setBu(v as BusinessUnitId)
            }}
            disabled={savePlan.isPending}
          >
            {buyers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Month">
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} disabled={savePlan.isPending} />
        </Field>
        <Field label="P50 (tonnes)" hint="P10 and P90 follow the line’s horizon band">
          <Input type="number" min={0} step="any" aria-label="P50 (tonnes)" value={p50} onChange={(e) => setP50(e.target.value)} disabled={savePlan.isPending} />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!valid || savePlan.isPending}>
          {savePlan.isPending ? 'Saving…' : 'Save plan volume'}
        </Button>
        {savePlan.data && (
          <span className="text-xs text-pos-text">
            Written {fmtNum(savePlan.data.written, 0)} plan {savePlan.data.written === 1 ? 'row' : 'rows'} · audit #{savePlan.data.auditId}
          </span>
        )}
      </div>
      {savePlan.error != null && <ErrorNote error={new Error(procErrorMessage(savePlan.error))} />}
    </form>
  )
}
