/* Irregular-rhythm (AFib) alerts from Google (docs/requirements/requirements-rhythm-alerts.md).
   Google's finding, passed on as it is: never a diagnosis of our own (NFR-019). */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type RhythmAlert, type SummaryResponse, type VitalsResponse, markRhythmAlertsSeen } from '../lib/api'
import { formatShortDate } from '../lib/dates'
import { plural } from '../lib/format'
import { Icon } from './icons'
import { Button, Card, CardHead } from './ui'

/** "Dec 2, 02:10–05:40" (the times are the server's local ones, as synced). */
export function rhythmWhen(a: RhythmAlert): string {
  return `${formatShortDate(a.start.slice(0, 10))}, ${a.start.slice(11, 16)}–${a.end.slice(11, 16)}`
}

const EMERGENCY = 'Chest pain, fainting or trouble breathing? Get emergency care now.'

/** Today: stays at the top until "Got it", on every device. */
export function RhythmAlertBanner({ alerts }: { alerts: RhythmAlert[] | undefined }) {
  const qc = useQueryClient()
  const seen = useMutation({
    mutationFn: markRhythmAlertsSeen,
    onSuccess: ({ unseen }) => {
      qc.setQueryData<SummaryResponse>(['summary'], (old) => old && { ...old, rhythm_alerts: unseen })
      void qc.invalidateQueries({ queryKey: ['vitals'] })
    },
  })
  if (!alerts?.length) return null
  return (
    <section
      aria-labelledby="rhythm-h"
      data-testid="rhythm-banner"
      className="mt-5 mb-6 flex items-start gap-2.5 rounded-card border-2 border-attention-text bg-attention-bg p-4 text-fg"
    >
      <Icon name="alert" size={20} className="mt-0.5 shrink-0 text-attention-text" />
      <div className="min-w-0">
        <h2 id="rhythm-h" className="m-0 font-heading text-lg font-bold text-attention-text">
          {alerts.length > 1 ? `${plural(alerts.length, 'irregular rhythm alert')} from Google` : 'Irregular rhythm alert from Google'}
        </h2>
        <p className="m-0 mt-1 font-semibold tabular-nums">
          {alerts.slice(0, 3).map(rhythmWhen).join(' · ')}
          {alerts.length > 3 && ` · and ${alerts.length - 3} more on Vitals`}
        </p>
        <p className="m-0 mt-1 max-w-[70ch]">
          Google's check found signs of an irregular rhythm that can be AFib (atrial fibrillation). It isn't a diagnosis. Show it to a
          doctor, even if you feel fine.
        </p>
        <p className="m-0 mt-1 max-w-[70ch] font-semibold">{EMERGENCY}</p>
        <Button className="mt-3" disabled={seen.isPending} onClick={() => seen.mutate(alerts.map((a) => a.id))}>
          Got it
        </Button>
        <p className="m-0 mt-1.5 text-sm text-fg-muted" role={seen.isError ? 'alert' : undefined}>
          {seen.isError ? "That didn't save. Try again." : 'The alert stays on the Vitals page.'}
        </p>
      </div>
    </section>
  )
}

/** Vitals: every alert, or whether there are none because the check is off. */
export function RhythmAlertsCard({ rhythm, className }: { rhythm: VitalsResponse['rhythm']; className?: string }) {
  const alerts = rhythm?.alerts ?? []
  const status = rhythm?.status ?? null
  if (!alerts.length && !status) return null
  return (
    <Card as="section" aria-labelledby="rhythm-card-h" className={className}>
      <CardHead id="rhythm-card-h" title="Irregular rhythm alerts" aside="from Google's AFib check" />
      {alerts.length > 0 ? (
        <>
          <ul className="m-0 list-none p-0">
            {alerts.map((a) => (
              <li key={a.id} className="flex items-center gap-2.5 border-t border-border py-2.5 font-semibold tabular-nums first:border-0 first:pt-0">
                <Icon name="alert" size={18} className="shrink-0 text-attention-text" />
                {rhythmWhen(a)}
              </li>
            ))}
          </ul>
          <p className="m-0 mt-2 max-w-[70ch]">
            Signs of an irregular rhythm that can be AFib, not a diagnosis. Show {alerts.length > 1 ? 'these' : 'this'} to a doctor, even if you
            feel fine. {EMERGENCY}
          </p>
          {status && !status.on && <p className="m-0 mt-2 max-w-[70ch]">Alerts are off now, so new ones won't come in. Turn them on in the Google Health app.</p>}
        </>
      ) : status?.on ? (
        <p className="m-0 max-w-[70ch]">
          No alerts. The check only looks now and then, so this doesn't rule out a heart problem.
          {status.checked_until && <span className="text-fg-muted"> Last data checked: {formatShortDate(status.checked_until.slice(0, 10))}.</span>}
        </p>
      ) : (
        <p className="m-0 max-w-[70ch]">Alerts are off, so Google isn't checking for an irregular rhythm. You can turn them on in the Google Health app.</p>
      )}
    </Card>
  )
}
