import { useId, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PERSONA_LABEL, TIER_LABEL, figureState, type Derivation, type DerivationInput, type Persona, type SourceRef } from '@shared/procurement'
import type { OverrideBody, OverrideResult } from '@shared/procurement-views'
import { Button, Chip, DataTable, Drawer, ErrorNote, Field, Input, PanelSkeleton, Textarea, type Column } from '../../../ui'
import { fmtDate, fmtPct } from '../../../design/format'
import { useAssistantContext } from '../../assistant/context'
import { derivationSummary } from '../../assistant/summaries-procurement'
import { procErrorMessage, procKeys, useDerivation as useDerivationQuery, useOverride, useRevertOverride } from '../api'
import { useDerivation } from './derivation-context'
import { FigureChip } from './ModeledFigure'
import { TIER_TONE, fmtByUnit, isDerivation, overrideAllowed, overrideKind, placeholderFor } from './units'

// The one derivation drawer of the procurement section: reads the id the context holds, fetches
// GET /derivations/:id and shows the figure's formula, anchored inputs with tiers and sources,
// the scale prior and horizon band when present, the "Ask SMC" question, and the CFO override
// form in the footer. Three decisions: the persona is a prop (the layout passes the one its
// persona hook holds, so a switch re-renders the form and the drawer compiles without the shell);
// the override posts the hub body { kind, target, value, note } with kind read off the id prefix
// (`req:` → requirement, `coef:` → coefficient) and any other id gets a sentence instead of a form,
// because the server refuses such targets; and a successful write puts the returned derivation
// straight into the query cache so the chip flips before the refetch. While open, the drawer publishes its derivation
// to the assistant (derivationSummary), so a question asked over it reads the figure on screen.

function SourceLink({ s }: { s: SourceRef }) {
  return (
    <span className="text-xs">
      {s.url ? (
        <a href={s.url} target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2 hover:text-brand">
          {s.name}
        </a>
      ) : (
        s.name
      )}
      {s.date && <span className="text-faint"> · {fmtDate(s.date)}</span>}
      {s.note && <span className="block text-2xs text-muted">{s.note}</span>}
    </span>
  )
}

const INPUT_COLUMNS: Column<DerivationInput>[] = [
  {
    key: 'input',
    header: 'Input',
    cell: (i) => (
      <div>
        <div className="text-foreground">{i.label}</div>
        <div className="num text-2xs text-faint">{i.anchorId}</div>
      </div>
    ),
  },
  { key: 'value', header: 'Value', numeric: true, cell: (i) => (typeof i.value === 'number' ? fmtByUnit(i.value, i.unit) : `${i.value} ${i.unit}`.trim()) },
  {
    key: 'tier',
    header: 'Tier',
    cell: (i) => (
      <Chip tone={TIER_TONE[i.tier]} title={TIER_LABEL[i.tier]}>
        {i.tier}
      </Chip>
    ),
  },
  { key: 'source', header: 'Source', cell: (i) => <SourceLink s={i.source} /> },
]

function Body({ d }: { d: Derivation }) {
  const shown = d.override?.value ?? d.value
  return (
    <div className="space-y-5 text-sm">
      <section>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <div className="display text-[1.9rem] font-light leading-none text-foreground">
            {fmtByUnit(shown, d.unit)}
          </div>
          <FigureChip state={figureState(d)} />
        </div>
        {d.low != null && d.high != null && (
          <p className="mt-1 text-xs text-muted">
            range {fmtByUnit(d.low, d.unit)} – {fmtByUnit(d.high, d.unit)}
          </p>
        )}
        {d.override && (
          <p className="mt-2 text-xs text-muted">
            Client figure entered {fmtDate(d.override.at)} by {PERSONA_LABEL[d.override.persona]}
            {d.override.note ? ` — ${d.override.note}` : ''}. Modeled value {fmtByUnit(d.value, d.unit)}.
          </p>
        )}
      </section>

      <section>
        <h3 className="label mb-1">Formula</h3>
        <code className="num block whitespace-pre-wrap rounded bg-surface-2 px-2 py-1.5 text-xs text-foreground">{d.formula}</code>
      </section>

      <section>
        <h3 className="label mb-1">Inputs</h3>
        <DataTable dense columns={INPUT_COLUMNS} rows={d.inputs} rowKey={(i) => i.anchorId} caption="Derivation inputs" empty="No inputs listed." />
      </section>

      {d.scalePrior && (
        <section>
          <h3 className="label mb-1">Scale prior</h3>
          <p className="text-xs text-muted">
            <span className="num text-foreground">
              {fmtByUnit(d.scalePrior.low, d.scalePrior.unit)} – {fmtByUnit(d.scalePrior.high, d.scalePrior.unit)}
            </span>{' '}
            a year — {d.scalePrior.note}. This is how far our ignorance of the client’s scale spans, not demand uncertainty.
          </p>
        </section>
      )}

      {d.horizonBand && (
        <section>
          <h3 className="label mb-1">Forecast band (defines P10 / P90)</h3>
          <p className="text-xs text-muted">
            <span className="num text-foreground">
              ±{fmtPct(d.horizonBand.h1Pct, 0)} at 1 month → ±{fmtPct(d.horizonBand.h12Pct, 0)} at 12 → ±{fmtPct(d.horizonBand.h24Pct, 0)} at 24
            </span>
            , widening linearly. <Chip tone="modeled">Modeled</Chip> editable per line; the P10 cap uses this band, never the scale prior.
          </p>
        </section>
      )}

      <section>
        <h3 className="label mb-1">Sources</h3>
        {d.sources.length === 0 ? (
          <p className="text-xs text-muted">No sources listed.</p>
        ) : (
          <ul className="space-y-1">
            {d.sources.map((s) => (
              <li key={`${s.name}-${s.date ?? ''}`}>
                <SourceLink s={s} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.askSmc && (
        <section className="rounded-md border border-border bg-surface-2/50 px-3 py-2">
          <Chip tone="watch">Ask SMC</Chip>
          <p className="mt-1 text-xs text-muted">{d.askSmcQuestion ?? 'The client can replace this estimate with its own figure.'}</p>
        </section>
      )}

      <p className="text-2xs text-muted">Tier A disclosed or verified · B derived from disclosed anchors · C analyst estimate. Confidence of this figure: {d.confidence}.</p>
    </div>
  )
}

function OverrideForm({ d, kind, persona }: { d: Derivation; kind: OverrideBody['kind']; persona: Persona }) {
  const allowed = overrideAllowed(persona)
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const qc = useQueryClient()
  const override = useOverride()
  const revert = useRevertOverride()
  const n = Number(value)
  // The server refuses a zero or negative figure (requirements.ts overrideValue), so the form does too.
  const valid = value.trim() !== '' && Number.isFinite(n) && n > 0
  const pending = override.isPending || revert.isPending
  const sync = (r: OverrideResult) => {
    if (r.derivation) qc.setQueryData(procKeys.derivation(d.id), r.derivation)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!allowed || !valid) return
    override.mutate(
      { kind, target: d.id, value: n, note: note.trim() || null },
      {
        onSuccess: (r) => {
          sync(r)
          setValue('')
          setNote('')
        },
      },
    )
  }
  const error = override.error ?? revert.error
  const hint = allowed ? `Entered as ${PERSONA_LABEL[persona]} · persona-stamped and audited, no PIN` : `Only the CFO or the Head of Procurement may enter a client figure · demo persona: ${PERSONA_LABEL[persona]}`
  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Client figure override">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Field label={`Client figure (${d.unit})`}>
          <Input type="number" min={0} step="any" aria-label="Client figure" value={value} onChange={(e) => setValue(e.target.value)} disabled={!allowed || pending} placeholder={placeholderFor(d.override?.value ?? d.value, d.unit)} />
        </Field>
        <Field label="Note">
          <Textarea aria-label="Note" rows={2} className="min-h-0" value={note} onChange={(e) => setNote(e.target.value)} disabled={!allowed || pending} placeholder="Why the client figure differs" />
        </Field>
      </div>
      {error != null && <ErrorNote error={new Error(procErrorMessage(error))} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={!allowed || !valid || pending}>
          Use this as the client figure
        </Button>
        {d.override && (
          <Button size="sm" disabled={!allowed || pending} onClick={() => revert.mutate(d.id, { onSuccess: sync })}>
            Revert to modeled
          </Button>
        )}
        <span className="text-2xs text-muted">{hint}</span>
      </div>
    </form>
  )
}

/** The footer: the override form for a requirement anchor or a coefficient, a sentence for a figure derived from other inputs. */
function OverrideFooter({ d, persona }: { d: Derivation; persona: Persona }) {
  const kind = overrideKind(d.id)
  if (!kind) return <p className="text-xs text-muted">Derived figure — it follows from the inputs above, so there is no client figure to enter here; override one of its inputs instead.</p>
  return <OverrideForm key={d.id} d={d} kind={kind} persona={persona} />
}

/** A 200 body that is not a derivation: its message when it carries one, else a fixed sentence. */
const bodyMessage = (body: unknown): string => {
  const m = (body as { message?: unknown } | null)?.message
  return typeof m === 'string' && m ? m : 'The server answered without a derivation'
}

export function DerivationDrawer({ persona }: { persona: Persona }) {
  const { current, close } = useDerivation()
  const q = useDerivationQuery(current)
  const bodyId = useId()
  const d = isDerivation(q.data) ? q.data : null
  // While it is open, the drawer publishes the derivation it shows (A11): the assistant and the AI analyst read it beside
  // the page, within its own byte reserve (summaries-procurement DERIVATION_RESERVE_BYTES); closed, it publishes nothing.
  useAssistantContext(() => (current != null && d ? derivationSummary(d) : null), [current, d])
  const failed = q.isError || (q.data != null && !d)
  const eyebrow = d ? `Derivation · tier ${d.confidence} · ${TIER_LABEL[d.confidence]}` : 'Derivation'
  const title = d?.label ?? (failed ? 'Derivation unavailable' : 'Loading derivation…')
  const error = q.isError ? procErrorMessage(q.error) : failed ? bodyMessage(q.data) : null
  return (
    <Drawer open={current != null} onClose={close} eyebrow={eyebrow} title={title} describedBy={bodyId} footer={d ? <OverrideFooter d={d} persona={persona} /> : undefined}>
      <div id={bodyId}>{error != null ? <ErrorNote error={new Error(error)} onRetry={() => q.refetch()} /> : d ? <Body d={d} /> : <PanelSkeleton rows={6} />}</div>
    </Drawer>
  )
}
