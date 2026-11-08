import { UNIVERSE } from '@shared/universe'
import { ML_ASSETS } from '@shared/ml'
import { useModules } from '../../../store/modules-context'
import { useSettings } from '../../../store/settings-context'
import { EmptyState, ErrorNote, Explainer, Panel, PanelSkeleton } from '../../../ui'
import { useMlPredictions } from '../api'
import { JobControls } from '../components/JobControls'
import { OosPanel } from '../components/OosPanel'
import { SignalCard } from '../components/SignalCard'
import { useAssistantContext } from '../../assistant/context'
import { mlSignalSummary } from '../../assistant/summaries'

export default function SignalPage() {
  const { asset } = useSettings()
  const { assets } = useModules()
  const preds = useMlPredictions()
  useAssistantContext(() => mlSignalSummary(preds.data, asset), [preds.data, asset])
  // Modelled assets of the enabled modules, the selected one first, so they can be compared.
  const modelled = ML_ASSETS.filter((m) => assets.includes(m))
  const order = modelled.includes(asset) ? [asset, ...modelled.filter((m) => m !== asset)] : modelled
  const cashOnly = !ML_ASSETS.includes(asset)

  return (
    <div className="space-y-6">
      {cashOnly && (
        <Panel>
          <EmptyState compact title={`No model for ${UNIVERSE[asset].label.toLowerCase()}`}>
            It has no daily price series — only a monthly cash price (IMF via FRED) — so the 20-day direction model cannot be trained. The modelled
            assets are shown below.
          </EmptyState>
        </Panel>
      )}
      {preds.isLoading ? (
        <Panel><PanelSkeleton rows={6} /></Panel>
      ) : preds.error ? (
        <Panel><ErrorNote error={preds.error} onRetry={() => preds.refetch()} /></Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {order.map((m) => (
            <SignalCard key={m} metal={m} prediction={preds.data?.find((p) => p.metal === m)} />
          ))}
        </div>
      )}

      {!cashOnly && <OosPanel asset={asset} />}

      <Panel title="Model jobs" density="dense">
        <JobControls />
      </Panel>

      <Explainer title="What this signal is, and what it is not">
        <p>
          For each asset, a classifier estimates the probability that its reference price (the front-month futures close for metals) is
          higher 20 trading days from now. The model is gradient-boosted trees or a regularized logistic regression, whichever the asset&rsquo;s
          own training data favours. It trains on the whole price history (back to 2000 where Yahoo has it). The inputs are momentum,
          volatility, trend, the dollar, 10-year yields, VIX, equities and seasonality, plus a relative-value ratio where the asset has a
          pair (gold/silver). Feeds that start later are added where they exist: benchmark-ETF volume, real yields and breakevens,
          speculator COT positioning, futures open interest and the futures curve.
        </p>
        <p>
          The probability should be <strong>calibrated</strong>: across past out-of-sample predictions, readings near 60% should have come true
          about 60% of the time. The Calibration tab checks this. The band under the number is what actually happened historically when
          the model gave a similar reading.
        </p>
        <p>
          The model is <strong>validated</strong> by retraining it each year on past data only, testing it on the following year, and
          checking that its edge beats label-shuffled models. Until it passes, the number is shown muted and must not drive decisions. The
          permutation threshold is Bonferroni-corrected within each module&rsquo;s family of markets (the fund&rsquo;s six, the procurement
          module&rsquo;s four), never across modules.
        </p>
      </Explainer>
    </div>
  )
}
