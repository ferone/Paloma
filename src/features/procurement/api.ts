import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isModuleDisabled } from '@shared/api'
import type { AssetId } from '@shared/universe'
import { LADDER_LABEL, PERSONA_LABEL, PROC_ERROR_CODES, type AuditVerifyResponse, type CoverageResponse, type Derivation, type LandedCostResponse, type Origin, type ProcAction, type ProcErrorBody, type ProcMeta } from '@shared/procurement'
import {
  PROC_VIEW_PATHS,
  type AlertRecomputeResult,
  type ApprovalFromRecommendationBody,
  type ApprovalListView,
  type ApprovalRow,
  type BookView,
  type CommitteeReportView,
  type FxMode,
  type LandedCostQuoteParams,
  type OutlookView,
  type OverrideBody,
  type OverrideResult,
  type PolicyPutBody,
  type PolicyView,
  type ProcOverview,
  type RequirementsView,
  type StrategyView,
  type TransitionBody,
} from '@shared/procurement-views'
import { api } from '../../api/client'
import { fmtUsdCompact } from '../../design/format'

// TanStack Query hooks for /api/procurement: the view BFF (GET /views/*) and the domain endpoints
// the pages read and write. ONE key registry: every key starts with 'procurement', so a mutation
// invalidates the whole module at once. The X-Persona header is added by the axios interceptor
// built in Stage 6, not here: accepting a recommendation posts only { recommendationId, note } to
// POST /approvals/from-recommendation (the hub's approvalFromRecommendationSchema) and the server
// reads the persona from the header. A 401 admin_required on PUT /policy is replayed by the
// existing src/api/admin.ts interceptor (AdminGate dialog), nothing to add. Request functions are
// exported beside their hooks so they can be tested without a QueryClient.

const BASE = '/procurement'
const ROOT = ['procurement'] as const
const url = (path: string) => `${BASE}${path}`

export const procKeys = {
  all: ROOT,
  meta: () => [...ROOT, 'meta'] as const,
  overview: () => [...ROOT, 'views', 'overview'] as const,
  requirements: (asset: AssetId) => [...ROOT, 'views', 'requirements', asset] as const,
  outlook: (asset: AssetId) => [...ROOT, 'views', 'outlook', asset] as const,
  strategy: (asset: AssetId, origin: Origin | null, fx: FxMode) => [...ROOT, 'views', 'strategy', asset, origin, fx] as const,
  book: () => [...ROOT, 'views', 'book'] as const,
  report: () => [...ROOT, 'views', 'report'] as const,
  derivation: (id: string | null) => [...ROOT, 'derivations', id] as const,
  policy: () => [...ROOT, 'policy'] as const,
  coverage: (asset: AssetId) => [...ROOT, 'coverage', asset] as const,
  landedCost: (params: LandedCostQuoteParams | null) => [...ROOT, 'landed-cost', params] as const,
  approvals: () => [...ROOT, 'approvals'] as const,
  audit: () => [...ROOT, 'audit', 'verify'] as const,
}

// ── Reads ───────────────────────────────────────────────────────────────────

export function useProcMeta() {
  return useQuery({
    queryKey: procKeys.meta(),
    queryFn: async () => (await api.get<ProcMeta>(url(PROC_VIEW_PATHS.meta))).data,
    staleTime: 5 * 60_000,
  })
}

export function useProcOverview() {
  return useQuery({
    queryKey: procKeys.overview(),
    queryFn: async () => (await api.get<ProcOverview>(url(PROC_VIEW_PATHS.overview))).data,
  })
}

export function useRequirementsView(asset: AssetId) {
  return useQuery({
    queryKey: procKeys.requirements(asset),
    queryFn: async () => (await api.get<RequirementsView>(url(PROC_VIEW_PATHS.requirements), { params: { asset } })).data,
    placeholderData: keepPreviousData,
  })
}

export function useOutlook(asset: AssetId) {
  return useQuery({
    queryKey: procKeys.outlook(asset),
    queryFn: async () => (await api.get<OutlookView>(url(PROC_VIEW_PATHS.outlook), { params: { asset } })).data,
    placeholderData: keepPreviousData,
  })
}

export function useStrategy(asset: AssetId, origin: Origin | null, fx: FxMode) {
  return useQuery({
    queryKey: procKeys.strategy(asset, origin, fx),
    queryFn: async () => (await api.get<StrategyView>(url(PROC_VIEW_PATHS.strategy), { params: { asset, origin: origin ?? undefined, fx } })).data,
    placeholderData: keepPreviousData,
  })
}

export function useBook() {
  return useQuery({
    queryKey: procKeys.book(),
    queryFn: async () => (await api.get<BookView>(url(PROC_VIEW_PATHS.book))).data,
  })
}

export function useCommitteeReport() {
  return useQuery({
    queryKey: procKeys.report(),
    queryFn: async () => (await api.get<CommitteeReportView>(url(PROC_VIEW_PATHS.report))).data,
  })
}

/** The derivation behind a figure (drawer); disabled until a figure is picked. */
export function useDerivation(id: string | null) {
  return useQuery({
    queryKey: procKeys.derivation(id),
    enabled: !!id,
    queryFn: async () => (await api.get<Derivation>(url(`${PROC_VIEW_PATHS.derivations}/${encodeURIComponent(id ?? '')}`))).data,
    staleTime: 60_000,
  })
}

export function usePolicy() {
  return useQuery({
    queryKey: procKeys.policy(),
    queryFn: async () => (await api.get<PolicyView>(url(PROC_VIEW_PATHS.policy))).data,
  })
}

export function useCoverage(asset: AssetId) {
  return useQuery({
    queryKey: procKeys.coverage(asset),
    queryFn: async () => (await api.get<CoverageResponse>(url('/coverage'), { params: { asset } })).data,
    placeholderData: keepPreviousData,
  })
}

/** What-if landed-cost quote (never persisted); disabled until the page has parameters. */
export function useLandedCostQuote(params: LandedCostQuoteParams | null) {
  return useQuery({
    queryKey: procKeys.landedCost(params),
    enabled: params != null,
    queryFn: async () => (await api.post<LandedCostResponse>(url('/landed-cost/quote'), params)).data,
    placeholderData: keepPreviousData,
  })
}

export function useApprovals() {
  return useQuery({
    queryKey: procKeys.approvals(),
    queryFn: async () => (await api.get<ApprovalListView>(url(PROC_VIEW_PATHS.approvals))).data,
  })
}

export function useAuditVerify() {
  return useQuery({
    queryKey: procKeys.audit(),
    queryFn: async () => (await api.get<AuditVerifyResponse>(url(PROC_VIEW_PATHS.auditVerify))).data,
  })
}

// ── Writes (every one invalidates the whole module) ─────────────────────────

/** CFO / Head override of a modeled figure: persona-stamped, audited, no PIN. */
export function useOverride() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: OverrideBody) => (await api.post<OverrideResult>(url(PROC_VIEW_PATHS.overrides), body)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: procKeys.all }),
  })
}

export function useRevertOverride() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (anchorId: string) => (await api.delete<OverrideResult>(url(`${PROC_VIEW_PATHS.overrides}/${encodeURIComponent(anchorId)}`))).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: procKeys.all }),
  })
}

/** POST /approvals/from-recommendation: the server drafts and submits the approval; the persona travels in the X-Persona header, never in the body. */
export async function postRecommendation(body: ApprovalFromRecommendationBody): Promise<ApprovalRow> {
  return (await api.post<ApprovalRow>(url(PROC_VIEW_PATHS.approvalsFromRecommendation), body)).data
}

/** The desk accepts a recommendation. */
export function useSubmitRecommendation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: postRecommendation,
    onSuccess: () => qc.invalidateQueries({ queryKey: procKeys.all }),
  })
}

export interface TransitionInput {
  id: number
  action: ProcAction
  body?: TransitionBody
}

/** approve / reject / escalate / withdraw / execute / supersede; a refusal is a ProcErrorBody (procErrorMessage). */
export function useTransition() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, action, body }: TransitionInput) => (await api.post<ApprovalRow>(url(`${PROC_VIEW_PATHS.approvals}/${id}/${action}`), body ?? { reason: null })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: procKeys.all }),
  })
}

export function useSavePolicy() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: PolicyPutBody) => (await api.put<PolicyView>(url(PROC_VIEW_PATHS.policy), body)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: procKeys.all }),
  })
}

export function useRecomputeAlerts() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => (await api.post<AlertRecomputeResult>(url('/alerts/recompute'))).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: procKeys.all }),
  })
}

// ── Errors ──────────────────────────────────────────────────────────────────

const DASH = '—'
const MINUS = '−'

/** ₱1.6B / ₱320M; em dash for a missing value. Local until fmtPhp lands in src/design/format.ts (Stage 6). */
export function fmtPhpCompact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })
  return `${n < 0 ? MINUS : ''}₱${s}`
}

type ProcError = Exclude<ProcErrorBody, { status: 'module_disabled' }>

/** A body whose `error` is one of the hub's PROC_ERROR_CODES (the six coded refusals). */
function isProcError(x: unknown): x is ProcError {
  return typeof x === 'object' && x !== null && (PROC_ERROR_CODES as readonly unknown[]).includes((x as { error?: unknown }).error)
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a')

/** Axios error → readable message for every ProcErrorBody variant, then the server message / code, then the axios message. */
export function procErrorMessage(err: unknown): string {
  const body: unknown = (err as { response?: { data?: unknown } } | null)?.response?.data
  if (isModuleDisabled(body)) return body.message || 'Commodity Procurement is switched off in Settings → Modules'
  if (isProcError(body)) {
    switch (body.error) {
      case 'doa_exceeded': {
        const tier = PERSONA_LABEL[body.requiredTier] ?? body.requiredTier
        const ladder = lowerFirst(LADDER_LABEL[body.ladder] ?? body.ladder)
        // Hub DoaPolicy: a limit of 0 is "no authority on this ladder"; null is unlimited (or no figure), so no peso amount is shown.
        if (body.limitPhp === 0) return `No ${ladder} for this persona — requires ${tier}`
        if (body.limitPhp == null) return `Exceeds the ${ladder} limit — requires ${tier}`
        const usd = body.limitUsd != null ? ` (≈ ${fmtUsdCompact(body.limitUsd)})` : ''
        return `Exceeds the ${ladder} limit of ${fmtPhpCompact(body.limitPhp)}${usd} — requires ${tier}`
      }
      case 'maker_checker':
        return 'The approver must differ from the maker (maker-checker)'
      case 'invalid_transition':
        return `Cannot ${body.action} ${article(body.from)} ${body.from} item`
      case 'persona_not_allowed':
        return 'This persona may not perform that action'
      case 'invalid_persona':
        return `Unknown persona; allowed: ${body.allowed.join(', ')}`
      case 'no_reference_price':
        return body.message
    }
  }
  const b = body as { error?: unknown; message?: unknown } | null | undefined
  if (typeof b?.message === 'string' && b.message) return b.message
  if (b?.error === 'admin_required') return 'Admin PIN required'
  if (typeof b?.error === 'string' && b.error) return b.error
  const m = (err as { message?: unknown } | null)?.message
  return typeof m === 'string' && m ? m : 'Request failed'
}
