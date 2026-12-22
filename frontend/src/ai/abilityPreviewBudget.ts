/** Wall-clock budget for AI ability dry-run previews (G22-49). */
const AI_ABILITY_PREVIEW_BUDGET_MS = 250

let previewDeadlineMs = 0

export function beginAiAbilityPreviewBudget(): void {
  previewDeadlineMs = Date.now() + AI_ABILITY_PREVIEW_BUDGET_MS
}

export function aiAbilityPreviewTimedOut(): boolean {
  return previewDeadlineMs > 0 && Date.now() > previewDeadlineMs
}

export function endAiAbilityPreviewBudget(): void {
  previewDeadlineMs = 0
}

export function aiAbilityPreviewBudgetMs(): number {
  return AI_ABILITY_PREVIEW_BUDGET_MS
}