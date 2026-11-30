/* Backend thresholds the Insights page needs but the API doesn't return yet
   (follow-up: expose them). Keep in step with backend/app/metrics/config.yaml. */

/** `journal_correlation.min_sample_size` */
export const CORRELATION_MIN_ENTRIES = 14

/** `sedentary.min_consecutive_days` */
export const SEDENTARY_MIN_STREAK = 3

/** The training-load lookback, max(`training_load.min_days`, 14). */
export const TRAINING_WINDOW_DAYS = 14
