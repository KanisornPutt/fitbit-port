/* Settings -> Coach: the morning digest switch (R4-11) and when it last ran, "Delete all chats"
   (R4-15) and the usage meter (R4-16). The digest
   is on by default; the server writes it, this card only turns it on or off. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type CoachSettings, fetchCoachSettings, updateCoachSettings } from '../../lib/api'
import { useChat } from '../coach/ChatProvider'
import { Card, WhyDisabled } from '../ui'
import { CoachUsage } from './CoachUsage'
import { WeeklyReviewSettings } from './WeeklyReviewSettings'
import { CARD_CONTAINER, ZoneRow } from './Zones'

export function digestLine(data: CoachSettings, now: Date = new Date()): string {
  if (!data.coach_enabled) return 'Coach is disabled on this server'
  if (!data.digest_enabled) return 'Off'
  const { last_run_at, last_status, today_note_id } = data.digest
  if (today_note_id !== null) {
    const ran = last_run_at ? new Date(last_run_at) : null
    if (ran && ran.toDateString() === now.toDateString())
      return `Written today at ${ran.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
    return 'Written today'
  }
  if (last_status === 'failed' && last_run_at && new Date(last_run_at).toDateString() === now.toDateString())
    return "Today's try didn't work. It tries again after the next sync."
  return "Waiting for last night's sleep to sync"
}

/** "Delete all chats": asks first, then clears the stored history. */
function DeleteChats() {
  const { removeAll } = useChat()
  const [step, setStep] = useState<'idle' | 'confirm' | 'busy' | 'done' | 'failed'>('idle')
  const run = async () => {
    setStep('busy')
    try {
      await removeAll()
      setStep('done')
    } catch {
      setStep('failed')
    }
  }
  return (
    <ZoneRow
      className="mt-5 border-t border-border pt-4"
      rightClassName="@[640px]:justify-items-start"
      left={
        <>
          <div className="font-semibold">Chat history</div>
          <p className="m-0 mt-1 text-sm text-fg-muted">Your chats with the coach are kept on this computer, so you can find them again.</p>
        </>
      }
      right={
        <>
          {step === 'confirm' || step === 'busy' ? (
            <div role="group" aria-label="Confirm deleting all chats" className="mt-3 grid gap-2">
              <p className="m-0 font-semibold">Delete every chat? This can't be undone.</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={step === 'busy'}
                  onClick={run}
                  className="min-h-11 rounded-xl bg-attention-text px-4 font-semibold text-bg disabled:opacity-60"
                >
                  {step === 'busy' ? 'Deleting…' : 'Yes, delete all'}
                </button>
                <button
                  type="button"
                  disabled={step === 'busy'}
                  onClick={() => setStep('idle')}
                  className="min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2"
                >
                  Keep them
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setStep('confirm')}
              className="mt-3 min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2"
            >
              Delete all chats
            </button>
          )}
          {step === 'done' && (
            <p role="status" className="m-0 mt-2 text-sm font-semibold">
              All chats deleted.
            </p>
          )}
          {step === 'failed' && (
            <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
              Couldn't delete the chats. Try again.
            </p>
          )}
        </>
      }
    />
  )
}

function Switch({
  labelId,
  helpId,
  on,
  disabled,
  why,
  onToggle,
}: {
  labelId: string
  helpId: string
  on: boolean
  disabled: boolean
  why: string | null
  onToggle: () => void
}) {
  return (
    <WhyDisabled reason={why} align="end">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={labelId}
        aria-describedby={helpId}
        disabled={disabled}
        onClick={onToggle}
        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
      >
        <span
          aria-hidden="true"
          className={`flex h-7 w-12 items-center rounded-full border border-border p-0.5 transition-colors ${on ? 'bg-main' : 'bg-track'}`}
        >
          <span className={`size-5 rounded-full bg-surface shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </span>
      </button>
    </WhyDisabled>
  )
}

const MODEL_CHOICES: { id: CoachSettings['digest_model']; label: string }[] = [
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
]

export function CoachCard() {
  const client = useQueryClient()
  const settings = useQuery({ queryKey: ['coach', 'settings'], queryFn: fetchCoachSettings })
  const save = useMutation({
    mutationFn: updateCoachSettings,
    onSuccess: (data) => {
      client.setQueryData(['coach', 'settings'], data)
      client.invalidateQueries({ queryKey: ['page-note'] })
    },
  })
  const data = settings.data
  // Off on the server is lasting (tooltip); a save in flight just greys the control for a moment.
  const why = data && !data.coach_enabled ? 'The coach is turned off on this server.' : null
  const disabled = !data || save.isPending
  const on = !!data && data.coach_enabled && data.digest_enabled
  const pageNotesOn = !!data && data.coach_enabled && data.page_notes_enabled

  return (
    <Card as="section" id="sec-coach" aria-labelledby="settings-coach" className={CARD_CONTAINER}>
      <h2 id="settings-coach" className="mb-4 font-heading text-[1.375rem] leading-tight font-bold">
        Coach
      </h2>
      {settings.isError && <p className="m-0 font-semibold text-warn-text">Couldn't read the coach settings.</p>}
      {settings.isLoading && <p className="m-0 text-fg-muted">Checking the coach…</p>}
      {data && (
        <>
          <ZoneRow
            first
            className="flex items-start justify-between gap-4"
            rightClassName="@[640px]:justify-items-start"
            left={
              <div className="min-w-0">
                <div id="coach-digest-label" className="font-semibold">
                  Morning digest
                </div>
                <p id="coach-digest-help" className="m-0 mt-1 text-sm text-fg-muted">
                  Once a day, after last night's sleep syncs, the coach writes a short note on Today. About one call a day.
                </p>
                <p className="m-0 mt-2 text-sm font-semibold" aria-live="polite">
                  {digestLine(data)}
                </p>
              </div>
            }
            right={
              <Switch
                labelId="coach-digest-label"
                helpId="coach-digest-help"
                on={on}
                disabled={disabled}
                why={why}
                onToggle={() => save.mutate({ digest_enabled: !data.digest_enabled })}
              />
            }
          />

          <ZoneRow
            className="mt-5"
            left={
              <>
                <div id="coach-model-label" className="font-semibold">
                  Morning digest model
                </div>
                <p id="coach-model-help" className="m-0 mt-1 text-sm text-fg-muted">
                  Sonnet is quicker and lighter on your plan. Opus thinks longer and uses more of it.
                </p>
              </>
            }
            right={
            <div role="radiogroup" aria-labelledby="coach-model-label" aria-describedby="coach-model-help" className="relative mt-2 flex gap-2">
              {MODEL_CHOICES.map((m) => {
                const selected = data.digest_model === m.id
                return (
                  <WhyDisabled key={m.id} reason={why} wrapperClassName="inline-flex">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() => !selected && save.mutate({ digest_model: m.id })}
                      className={`min-h-11 rounded-xl border px-4 font-semibold disabled:opacity-50 ${
                        selected ? 'border-main bg-main-tint text-main-text' : 'border-rule-strong bg-surface hover:bg-surface-2'
                      }`}
                    >
                      {m.label}
                    </button>
                  </WhyDisabled>
                )
              })}
            </div>
            }
          />

          <ZoneRow
            className="mt-5 flex items-start justify-between gap-4"
            rightClassName="@[640px]:justify-items-start"
            left={
              <div className="min-w-0">
                <div id="coach-pagenotes-label" className="font-semibold">
                  Page notes
                </div>
                <p id="coach-pagenotes-help" className="m-0 mt-1 text-sm text-fg-muted">
                  A few sentences from the coach under the headline on Journal, Sleep, Vitals, Activity, Insights and Goals. Made
                  when you open a page, once per day (it starts at 6 am), or when you press Write a new note. Uses Sonnet.
                </p>
                <p className="m-0 mt-2 text-sm font-semibold" aria-live="polite">
                  {!data.coach_enabled ? 'Coach is disabled on this server' : pageNotesOn ? 'On' : 'Off'}
                </p>
              </div>
            }
            right={
              <Switch
                labelId="coach-pagenotes-label"
                helpId="coach-pagenotes-help"
                on={pageNotesOn}
                disabled={disabled}
                why={why}
                onToggle={() => save.mutate({ page_notes_enabled: !data.page_notes_enabled })}
              />
            }
          />

          <WeeklyReviewSettings Switch={Switch} />
        </>
      )}
      {save.isError && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {save.error.message}
        </p>
      )}
      <DeleteChats />
      <CoachUsage />
    </Card>
  )
}
