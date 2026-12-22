/** Capitalize the first lowercase letter in an effect tooltip line; symbols/numbers unchanged. */
export function capitalizeTooltipEffectText(text: string): string {
  const m = text.match(/^(\s*)([a-z])/)
  if (!m) {
    return text
  }
  const lead = m[1]!.length
  return text.slice(0, lead) + m[2]!.toUpperCase() + text.slice(lead + 1)
}