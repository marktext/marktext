export const formatCount = (value: number, locale: string): string => {
  const safeValue = Number.isFinite(value) ? value : 0
  try {
    return new Intl.NumberFormat(locale).format(safeValue)
  } catch {
    return new Intl.NumberFormat('en').format(safeValue)
  }
}

export const formatCountPair = (
  total: number,
  selection: number | undefined,
  locale: string
): string => {
  const formattedTotal = formatCount(total, locale)
  if (selection == null) return formattedTotal
  return `${formatCount(selection, locale)} / ${formattedTotal}`
}

export const formatTimestamp = (
  value: number | null | undefined,
  locale: string
): string | null => {
  if (value == null || !Number.isFinite(value) || value <= 0) return null

  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short'
  }
  try {
    return new Intl.DateTimeFormat(locale, options).format(value)
  } catch {
    return new Intl.DateTimeFormat('en', options).format(value)
  }
}

const isValidTimestamp = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value > 0

/**
 * The creation time to display for a document. Saving replaces the file
 * atomically (temp file + rename), so the replacement's birthtime is the
 * save time, not when the document was created. Keep the earliest
 * birthtime observed for the path instead of the latest stat.
 *
 * One exception: a remembered creation time later than the file's last
 * modification cannot belong to the file now at this path (for example
 * the path was reused for an older copy), so the current stat wins then.
 */
export const resolveCreatedAt = (
  previous: number | null | undefined,
  next: number | null | undefined,
  modifiedAt?: number | null
): number | null => {
  if (
    isValidTimestamp(previous) &&
    isValidTimestamp(next) &&
    isValidTimestamp(modifiedAt) &&
    previous > modifiedAt &&
    next <= modifiedAt
  ) {
    return next
  }
  const candidates = [previous, next].filter(isValidTimestamp)
  return candidates.length ? Math.min(...candidates) : null
}
