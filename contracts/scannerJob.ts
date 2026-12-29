/** A terminal response can update only the submitted job. Retry reads,
 * never submissions or reconciliation writes. */
export function sameJob(
  expected: string | null | undefined,
  received: string | null | undefined
) {
  return !!expected && expected === received;
}
export function retryScannerRead(consecutiveFailures: number) {
  return consecutiveFailures < 3;
}
