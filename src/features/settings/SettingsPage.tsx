import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { IntegrationStatus } from '@shared/api'
import { DATABENTO_ROOTS } from '@shared/marketdata'
import { api } from '../../api/client'
import { requestAdminToken, setAdminToken } from '../../api/admin'
import { Button, Chip, Field, Input, PageHeader, Panel } from '../../ui'
import { ModelPicker } from '../macro/ai/ModelPicker'
import { ApiKeysPanel } from './ApiKeysPanel'
import { AssistantSettingsPanel } from '../assistant/AssistantSettingsPanel'
import { SchedulerPanel } from './SchedulerPanel'
import { TickerSettingsPanel } from './TickerSettingsPanel'
import { MlDevicePanel } from './MlDevicePanel'
import { ModulesPanel } from './ModulesPanel'
import { ProcurementPolicyPanel } from './ProcurementPolicyPanel'
import { useAdminStatus, useGeneralSettings, useLock, useSaveGeneral, useSecrets } from './api'

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        eyebrow="System"
        title="Settings"
        description="Modules, API keys, AI model, data budget and fund configuration. Changes need the admin PIN and apply immediately."
      />
      <ApiKeysPanel />

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <ModulesPanel />
        <Panel title="AI model" eyebrow="OpenRouter">
          <ModelPicker />
        </Panel>
        {/* Spans both columns, so it sits after the first full row (sparse grid placement would leave a hole beside Modules). */}
        <ProcurementPolicyPanel />
        <div className="grid gap-6">
          <BudgetPanel />
          <Panel title="Fund configuration" eyebrow="Portfolio">
            <p className="text-sm leading-relaxed text-muted">
              Inception date, base NAV per unit, physical-metal haircut, risk-free rate and the benchmark blend are edited with the ledger, where their effect on
              NAV is visible.
            </p>
            <Link to="/portfolio/ledger" className="mt-4 inline-block text-sm text-brand underline underline-offset-2">
              Open fund settings in the ledger
            </Link>
          </Panel>
        </div>
        <AssistantSettingsPanel />
        <SchedulerPanel />
        <MlDevicePanel />
        <TickerSettingsPanel />
        <AdminPanel />
        <StoragePanel />
      </div>
    </>
  )
}

function BudgetPanel() {
  const general = useGeneralSettings()
  const save = useSaveGeneral()
  // null = untouched, so the fields show the saved values without syncing state.
  const [edit, setEdit] = useState<string | null>(null)
  const [editCeiling, setEditCeiling] = useState<string | null>(null)
  const draft = edit ?? (general.data ? String(general.data.databentoBudget) : '')
  const draftCeiling = editCeiling ?? (general.data ? String(general.data.databentoCeilingUsd) : '')
  const n = Number(draft)
  const c = Number(draftCeiling)
  const dirtyBudget = general.data !== undefined && draft !== '' && Number.isFinite(n) && n !== general.data.databentoBudget
  const dirtyCeiling = general.data !== undefined && draftCeiling !== '' && Number.isFinite(c) && c !== general.data.databentoCeilingUsd
  const dirty = dirtyBudget || dirtyCeiling
  const autoRoots = general.data?.databentoAutoRoots ?? []

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!dirty) return
    save.mutate(
      { ...(dirtyBudget ? { databentoBudget: n } : {}), ...(dirtyCeiling ? { databentoCeilingUsd: c } : {}) },
      {
        onSuccess: () => {
          setEdit(null)
          setEditCeiling(null)
        },
      },
    )
  }

  const toggleRoot = (root: string) => {
    const next = autoRoots.includes(root) ? autoRoots.filter((r) => r !== root) : [...autoRoots, root]
    save.mutate({ databentoAutoRoots: next })
  }

  return (
    <Panel title="Data spend guard" eyebrow="Databento">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Field label="Max cost per pull (USD)" hint="Any download estimated above this is refused unless explicitly overridden." className="w-56">
          <Input type="number" min={0} max={1000} step={0.5} value={draft} onChange={(e) => setEdit(e.target.value)} />
        </Field>
        <Field label="Cumulative ceiling (USD)" hint="Total the Databento ledger may reach; set it to the free quota you have left." className="w-56">
          <Input type="number" min={0} max={10000} step={1} value={draftCeiling} onChange={(e) => setEditCeiling(e.target.value)} />
        </Field>
        <Button type="submit" size="sm" variant="primary" disabled={!dirty || save.isPending}>
          Save
        </Button>
        {save.isSuccess && !dirty && <span className="text-xs text-pos-text">Saved</span>}
      </form>
      <fieldset className="mt-4 border-t border-border pt-3">
        <legend className="label mb-1.5">Auto-pull roots</legend>
        <p className="mb-2 text-xs leading-relaxed text-muted">
          Roots with stored history are pulled nightly anyway. Tick a root here to let the nightly job <em>start</em> it from scratch — that is a paid pull.
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {DATABENTO_ROOTS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-1.5 text-sm">
              <input type="checkbox" className="size-3.5 accent-brand" checked={autoRoots.includes(r)} disabled={save.isPending || !general.data} onChange={() => toggleRoot(r)} />
              <span className="num">{r}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </Panel>
  )
}

function AdminPanel() {
  const admin = useAdminStatus()
  const lock = useLock()
  const [changing, setChanging] = useState(false)
  const s = admin.data
  return (
    <Panel title="Admin PIN" eyebrow="Access">
      <p className="mb-4 text-sm leading-relaxed text-muted">
        The dashboard only listens on this computer. The PIN protects keys and settings from anyone else using it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {s && <Chip tone={!s.pinSet ? 'watch' : s.unlocked ? 'strong' : 'neutral'}>{!s.pinSet ? 'No PIN yet' : s.unlocked ? 'Unlocked' : 'Locked'}</Chip>}
        {s && !s.pinSet && (
          <Button size="sm" variant="primary" onClick={() => void requestAdminToken(false).then(() => admin.refetch())}>
            Create PIN
          </Button>
        )}
        {s?.pinSet && !s.unlocked && (
          <Button size="sm" onClick={() => void requestAdminToken(true).then(() => admin.refetch())}>
            Unlock
          </Button>
        )}
        {s?.unlocked && (
          <Button size="sm" variant="ghost" onClick={() => lock.mutate()}>
            Lock now
          </Button>
        )}
        {s?.pinSet && (
          <Button size="sm" variant="ghost" onClick={() => setChanging((v) => !v)}>
            Change PIN
          </Button>
        )}
      </div>
      {changing && <ChangePin onDone={() => (setChanging(false), void admin.refetch())} />}
    </Panel>
  )
}

function ChangePin({ onDone }: { onDone: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      const r = await api.post<{ token: string }>('/admin/pin', { pin: next, currentPin: current })
      setAdminToken(r.data.token)
      onDone()
    } catch (err) {
      const m = (err as { response?: { data?: { message?: string } } }).response?.data?.message
      setError(m ?? 'Could not change the PIN')
    }
  }
  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <Field label="Current PIN">
        <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </Field>
      <Field label="New PIN">
        <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      <Button type="submit" size="sm" variant="primary" disabled={current.length < 4 || next.length < 4}>
        Change
      </Button>
      {error && <p className="text-xs text-neg-text sm:col-span-3">{error}</p>}
    </form>
  )
}

function StoragePanel() {
  const status = useQuery({ queryKey: ['status'], queryFn: async () => (await api.get<IntegrationStatus>('/status')).data })
  const secrets = useSecrets()
  return (
    <Panel title="Local storage" eyebrow="Backup">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">Database</dt>
        <dd className="num break-all text-foreground">
          {status.data?.dbPath ?? '…'} {status.data && <Chip tone={status.data.dbReady ? 'strong' : 'avoid'}>{status.data.dbReady ? 'Ready' : 'Unavailable'}</Chip>}
        </dd>
        <dt className="text-muted">Encryption key</dt>
        <dd className="num break-all text-foreground">{secrets.data?.keyFile ?? '…'}</dd>
      </dl>
      <p className="mt-4 text-sm leading-relaxed text-muted">
        Back up both files together. The database holds the ledger, prices and the encrypted keys; the key file is what decrypts them. Without it, saved keys
        must be entered again (everything else is unaffected).
      </p>
    </Panel>
  )
}
