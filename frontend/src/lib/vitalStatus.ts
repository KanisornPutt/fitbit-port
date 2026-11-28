import type { AnomalyFlag } from './api'

/** FR-013's anomaly flag (the same one Vitals shows) -> status dot, so a
    flagged metric is never green here. */
export function vitalStatus(flag: AnomalyFlag | undefined): 'green' | 'red' | 'muted' {
  if (!flag || flag.status === 'insufficient_baseline') return 'muted'
  return flag.flagged ? 'red' : 'green'
}
