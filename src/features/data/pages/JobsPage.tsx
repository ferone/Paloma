import clsx from 'clsx'
import { Fragment, useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import type { JobRunRow, ScheduleConfig, ScheduleStatus } from '@shared/marketdata'
import { fmtAge, fmtDateTime } from '../../../design/format'
import { Button, Chip, DataTable, ErrorNote, Field, Input, Panel, PanelSkeleton, Select, type Column } from '../../../ui'
import { JobProgress, JobStateChip } from '../JobProgress'
import {
  errorMessage,
  useIntegrationStatus,
  useJobRuns,
  useJobs,
  useRunJob,
  useRunScheduleNow,
  useSaveSchedule,
  useSchedule,
  type RegisteredJob,
} from '../api'

// Layout (Stage 10 decision 18). The registered jobs are a list, not a table: in an auto-layout table
// a long unbroken token in a job's last message (a path, a series key) set its column's minimum width,
// the table outgrew the panel and scrolled inside it, and the Run buttons sat past the panel's right
// edge at 1440 px. Each job is now a row of two cells sized by the PANEL (a container query): from
// @lg (32rem) the text takes the free width and wraps, the actions take their own width and never
// wrap; below it (a phone) the actions sit under the text, so every Run button and variant select is
// inside the panel at 412 px without sideways scrolling; a description breaks anywhere too, so a long
// unbroken token in one (a path, a list of roots) never widens the page. A message — the job's last
// one, and every recent run's, which now sits under the run's job name so it gets the table's free
// width — is clamped to two lines and breaks anywhere, also in a phone's one-line table cells
// (index.css keeps those on one line); when it overflows, a button under it shows the whole text. The
// recent-runs table fits its panel at 412 px as well: below the same @lg its Started and Duration
// columns fold into a line under the job's name (RUNS_NARROW_FOLD), and the name breaks after its dots.

/** Jobs that need parameters or a paid confirmation are started from their own screen. */
const LAUNCHED_ELSEWHERE: Record<string, { to: string; label: string }> = {
  'marketdata.databento.backfill': { to: '/data/databento', label: 'Configure on Databento tab' },
}

/**
 * A job message clamped to two lines (decision 18): a long procurement summary never makes a row tall.
 * When the text overflows the clamp a button below it unfolds the whole text and folds it again (a
 * disclosure: keyboard-reachable, never hover only); screen readers read the whole text either way.
 * The overflow is measured with a ResizeObserver, so a message that fits shows no button.
 */
function JobMessage({ text, failed = false }: { text: string; failed?: boolean }) {
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const [el, setEl] = useState<HTMLParagraphElement | null>(null)
  const id = useId()
  useEffect(() => {
    // Measured only while folded: unfolded, the text has no overflow to read and the button stays.
    if (!el || open || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setOverflows(el.scrollHeight > el.clientHeight + 1))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el, open, text])
  return (
    <div className="min-w-0">
      {/* whitespace-normal: on phones a table cell keeps one line (index.css), but a message wraps and is clamped instead. */}
      <p ref={setEl} id={id} className={clsx('whitespace-normal text-2xs wrap-anywhere', failed ? 'text-neg-text' : 'text-muted', !open && 'line-clamp-2')}>
        {text}
      </p>
      {(overflows || open) && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="mt-0.5 text-2xs text-brand underline underline-offset-2 hover:text-foreground pointer-coarse:min-h-9"
        >
          {open ? 'Show less' : 'Show full message'}
        </button>
      )}
    </div>
  )
}

/** A job's state: the idle chip, or its progress (chip, start and finish, the bar while it runs) and its last message. */
function JobStateBlock({ job }: { job: RegisteredJob }) {
  if (job.state === 'idle') return <JobStateChip state="idle" />
  return (
    <div className="max-w-md space-y-1">
      {/* The message is rendered below, clamped, instead of JobProgress's unclamped paragraph. */}
      <JobProgress job={{ ...job, message: null }} label={job.startedAt ? `started ${fmtAge(job.startedAt)}` : ''} />
      {job.message && <JobMessage text={job.message} failed={job.state === 'failed'} />}
    </div>
  )
}

function JobsTable() {
  const jobs = useJobs()
  const status = useIntegrationStatus()
  const run = useRunJob()
  const [lastError, setLastError] = useState<string | null>(null)
  /** The variant chosen per job (by id); a job's first variant until another is picked. */
  const [chosen, setChosen] = useState<Record<string, string>>({})

  if (jobs.isLoading) return <PanelSkeleton rows={4} />
  if (jobs.error) return <ErrorNote error={jobs.error} onRetry={() => jobs.refetch()} />

  const needsDatabento = (name: string) => name.startsWith('marketdata.databento') && status.data && !status.data.databento
  const variantOf = (j: RegisteredJob) => j.variants?.find((v) => v.id === chosen[j.name]) ?? j.variants?.[0]

  const actions = (j: RegisteredJob) => {
    const elsewhere = LAUNCHED_ELSEWHERE[j.name]
    if (elsewhere)
      return (
        <Link to={elsewhere.to} className="whitespace-nowrap text-xs text-brand underline underline-offset-2">
          {elsewhere.label}
        </Link>
      )
    if (needsDatabento(j.name)) return <Chip tone="neutral" title="Add the Databento key in Settings → API keys">Not configured</Chip>
    const variant = variantOf(j)
    return (
      <>
        {j.variants && variant && (
          // w-max: the select is as wide as its longest option, so the chosen label is never cut.
          <div className="w-max shrink-0">
            <Select aria-label={`Variant of ${j.name}`} value={variant.id} onChange={(e) => setChosen((c) => ({ ...c, [j.name]: e.target.value }))}>
              {j.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </Select>
          </div>
        )}
        <Button
          size="sm"
          className="shrink-0 whitespace-nowrap"
          disabled={j.state === 'running' || (run.isPending && run.variables?.name === j.name)}
          onClick={() => {
            setLastError(null)
            run.mutate(variant ? { name: j.name, params: variant.params } : { name: j.name }, { onError: (e) => setLastError(errorMessage(e)) })
          }}
          aria-label={`Run ${j.name}`}
        >
          {j.state === 'running' ? 'Running…' : 'Run now'}
        </Button>
      </>
    )
  }

  const list = jobs.data!
  return (
    <>
      {lastError && <div className="mb-2"><ErrorNote error={new Error(lastError)} /></div>}
      {list.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted">No jobs registered.</p>
      ) : (
        <ul className="divide-y divide-border/60" aria-label="Registered background jobs">
          {list.map((j) => (
            <li key={j.name} className="grid gap-x-4 gap-y-2 py-2.5 first:pt-1 last:pb-1 @lg:grid-cols-[minmax(0,1fr)_auto] @lg:items-start">
              <div className="min-w-0 space-y-1.5">
                <div>
                  <div className="num text-xs font-medium text-foreground wrap-anywhere">{j.name}</div>
                  <div className="text-2xs text-muted wrap-anywhere">{j.description}</div>
                </div>
                <JobStateBlock job={j} />
              </div>
              <div className="flex items-center gap-2 whitespace-nowrap @lg:justify-end">{actions(j)}</div>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * A job name that a narrow column breaks after its dots (procurement. / data.refresh), not inside a
 * word; wrap-anywhere on its element is the last resort for a single part wider than the column.
 */
function JobName({ name }: { name: string }) {
  const parts = name.split('.')
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              .<wbr />
            </>
          )}
        </Fragment>
      ))}
    </>
  )
}

/** How long a finished run took ("14 s", "3 min"); null while it runs. */
function durationOf(r: JobRunRow): string | null {
  if (!r.finishedAt) return null
  const s = Math.max(0, (Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)
  return s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`
}

const runColumns: Column<JobRunRow>[] = [
  { key: 'id', header: '#', numeric: true, cell: (r) => r.id },
  {
    key: 'name',
    header: 'Job · message',
    cell: (r) => {
      const took = durationOf(r)
      return (
        // The message sits under the job name: the column the table gives its free width to.
        <div className="min-w-0 space-y-0.5">
          {/* whitespace-normal: a phone's table cells keep one line (index.css); the name may break after its dots. */}
          <div className="num whitespace-normal text-xs wrap-anywhere">
            <JobName name={r.name} />
          </div>
          {/* Below @lg the Started and Duration columns are folded away (RUNS_NARROW_FOLD): their values sit here instead. */}
          <div className="num whitespace-normal text-2xs text-muted @lg:hidden">
            {fmtDateTime(r.startedAt)}
            {took && ` · took ${took}`}
          </div>
          {r.message && <JobMessage text={r.message} failed={r.state === 'failed'} />}
        </div>
      )
    },
  },
  { key: 'state', header: 'Result', cell: (r) => <JobStateChip state={r.state} /> },
  // The two trailing columns are the ones a narrow panel folds away (RUNS_NARROW_FOLD counts from the 4th): keep them last.
  { key: 'started', header: 'Started', cell: (r) => <span className="num whitespace-nowrap text-xs">{fmtDateTime(r.startedAt)}</span> },
  {
    key: 'dur',
    header: 'Duration',
    numeric: true,
    cell: (r) => {
      const took = durationOf(r)
      return took ? <span className="whitespace-nowrap">{took}</span> : '—'
    },
  },
]

/**
 * Below @lg (the panel's width, the registered jobs' breakpoint) the recent-runs table drops its 4th and
 * 5th columns, Started and Duration, header and cells alike, and the job cell's line under the name
 * shows them instead: # | Job · message | Result then fits the panel at 412 px. A selector on a wrapper,
 * because DataTable hands a column's className to its cells only, never to its header.
 */
const RUNS_NARROW_FOLD = '@max-lg:[&_th:nth-child(n+4)]:hidden @max-lg:[&_td:nth-child(n+4)]:hidden'

function ScheduleForm({ status, registered }: { status: ScheduleStatus; registered: string[] }) {
  const save = useSaveSchedule()
  const runNow = useRunScheduleNow()
  const [cfg, setCfg] = useState<ScheduleConfig>({ enabled: status.enabled, timeUtc: status.timeUtc, skipWeekends: status.skipWeekends, jobs: status.jobs })
  const [extra, setExtra] = useState('')
  const known = [...new Set([...cfg.jobs, ...registered])]
  const dirty = JSON.stringify(cfg) !== JSON.stringify({ enabled: status.enabled, timeUtc: status.timeUtc, skipWeekends: status.skipWeekends, jobs: status.jobs })

  const toggleJob = (name: string) => setCfg((c) => ({ ...c, jobs: c.jobs.includes(name) ? c.jobs.filter((j) => j !== name) : [...c.jobs, name] }))
  const addExtra = () => {
    const n = extra.trim()
    if (/^[\w.:-]+$/.test(n) && !cfg.jobs.includes(n)) setCfg((c) => ({ ...c, jobs: [...c.jobs, n] }))
    setExtra('')
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(cfg)
      }}
    >
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" className="size-3.5 accent-brand" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} />
        Run the daily schedule
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Time (UTC)" hint="After the CME close; 22:30 UTC is 18:30 New York in summer">
          <Input type="time" className="num" value={cfg.timeUtc} onChange={(e) => setCfg({ ...cfg, timeUtc: e.target.value })} required />
        </Field>
        <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" className="size-3.5 accent-brand" checked={cfg.skipWeekends} onChange={(e) => setCfg({ ...cfg, skipWeekends: e.target.checked })} />
          Skip Saturdays and Sundays
        </label>
      </div>
      <fieldset className="min-w-0">
        <legend className="label mb-1.5">Jobs, run in this order</legend>
        <ul className="space-y-1">
          {known.map((name) => {
            const unregistered = !registered.includes(name)
            const order = cfg.jobs.indexOf(name)
            return (
              <li key={name}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="size-3.5 accent-brand" checked={order >= 0} onChange={() => toggleJob(name)} />
                  <span className="num w-5 text-right text-2xs text-faint">{order >= 0 ? order + 1 : ''}</span>
                  <span className="num min-w-0 text-xs wrap-anywhere">{name}</span>
                  {unregistered && (
                    <Chip tone="neutral" title="No domain has registered this job yet; the scheduler skips it until one does">
                      Not registered
                    </Chip>
                  )}
                </label>
              </li>
            )
          })}
        </ul>
        <div className="mt-2 flex gap-2">
          <Input
            aria-label="Add a job by name"
            placeholder="Add job by name, e.g. macro.cot"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addExtra()
              }
            }}
            className="num max-w-xs"
          />
          <Button size="sm" onClick={addExtra} disabled={!extra.trim()}>
            Add
          </Button>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button type="submit" variant="primary" disabled={!dirty || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save schedule'}
        </Button>
        <Button onClick={() => runNow.mutate()} disabled={status.running || runNow.isPending || dirty} title={dirty ? 'Save first' : undefined}>
          Run list now
        </Button>
        {save.isSuccess && !dirty && <span className="text-xs text-muted">Saved.</span>}
      </div>
      {save.error && <ErrorNote error={new Error(errorMessage(save.error))} />}
      {runNow.error && <ErrorNote error={new Error(errorMessage(runNow.error))} />}
    </form>
  )
}

function SchedulePanel() {
  const schedule = useSchedule()
  const jobs = useJobs()
  if (schedule.isLoading || jobs.isLoading) return <PanelSkeleton rows={6} />
  if (schedule.error) return <ErrorNote error={schedule.error} onRetry={() => schedule.refetch()} />
  const s = schedule.data!
  const last = s.lastRun
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <dt className="label">Status</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2">
            {s.running ? <Chip tone="brand">Running</Chip> : s.enabled ? <Chip tone="strong">Enabled</Chip> : <Chip tone="neutral">Off</Chip>}
            {s.isDefault && <span className="text-2xs text-muted">default</span>}
          </dd>
        </div>
        <div>
          <dt className="label">Next run</dt>
          <dd className="num mt-1 text-foreground">{s.nextRunAt ? fmtDateTime(s.nextRunAt) : '—'}</dd>
        </div>
      </dl>
      <ScheduleForm key={JSON.stringify([s.enabled, s.timeUtc, s.skipWeekends, s.jobs])} status={s} registered={(jobs.data ?? []).map((j) => j.name)} />
      {last && (
        <div className="border-t border-border pt-3">
          <div className="label mb-1.5">
            Last run · {last.date} · {last.finishedAt ? `finished ${fmtAge(last.finishedAt)}` : 'in progress'}
          </div>
          <ul className="space-y-0.5 text-xs">
            {last.results.map((r) => (
              <li key={r.job} className="flex justify-between gap-3">
                <span className="num min-w-0 wrap-anywhere">{r.job}</span>
                <span className={`min-w-0 text-right wrap-anywhere ${r.outcome === 'succeeded' ? 'text-pos-text' : r.outcome === 'failed' || r.outcome.startsWith('error') ? 'text-neg-text' : 'text-muted'}`}>{r.outcome}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export default function JobsPage() {
  const runs = useJobRuns(40)
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-4">
        <Panel title="Registered jobs" eyebrow="All domains" density="dense" provenance={{ source: 'In-process job registry', note: 'one run per job at a time' }}>
          <JobsTable />
        </Panel>
        <Panel title="Recent runs" density="dense" provenance={{ source: 'job_runs table', note: 'latest 40' }}>
          {runs.isLoading ? (
            <PanelSkeleton rows={5} />
          ) : runs.error ? (
            <ErrorNote error={runs.error} onRetry={() => runs.refetch()} />
          ) : (
            <div className={RUNS_NARROW_FOLD}>
              <DataTable dense columns={runColumns} rows={runs.data!} rowKey={(r) => String(r.id)} caption="Recent job runs" empty="No job has run yet." />
            </div>
          )}
        </Panel>
      </div>
      <Panel title="Daily schedule" eyebrow="On by default" density="dense" provenance={{ source: 'settings: scheduler', note: 'jobs run sequentially; unknown names are skipped' }}>
        <SchedulePanel />
      </Panel>
    </div>
  )
}
