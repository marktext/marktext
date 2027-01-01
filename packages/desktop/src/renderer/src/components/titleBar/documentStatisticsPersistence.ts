import type { FileWordCount } from '@shared/types/files'

export type StatMetric = keyof FileWordCount

export const DOCUMENT_STATISTICS_METRIC_STORAGE_KEY = 'document-statistics-metric'
export const DEFAULT_STAT_METRIC: StatMetric = 'word'

const STAT_METRICS: readonly StatMetric[] = ['word', 'character', 'paragraph', 'all']

export const isStatMetric = (value: unknown): value is StatMetric =>
  typeof value === 'string' && (STAT_METRICS as readonly string[]).includes(value)

export const loadStatMetric = (): StatMetric => {
  try {
    const value = localStorage.getItem(DOCUMENT_STATISTICS_METRIC_STORAGE_KEY)
    return isStatMetric(value) ? value : DEFAULT_STAT_METRIC
  } catch {
    return DEFAULT_STAT_METRIC
  }
}

export const saveStatMetric = (metric: StatMetric): void => {
  try {
    localStorage.setItem(DOCUMENT_STATISTICS_METRIC_STORAGE_KEY, metric)
  } catch {
    // Storage can be unavailable in private mode or when the quota is full.
    // The chosen metric still applies for this session.
  }
}

// An atomic save replaces the file, and the replacement's birthtime is the
// save time; no supported platform API lets us restore the original
// birthtime afterwards. Remembering the earliest birthtime observed for
// each path is what keeps "Created" stable across saves, tab switches and
// restarts. The store is bounded so it cannot grow without limit.
export const DOCUMENT_STATISTICS_CREATED_AT_STORAGE_KEY = 'document-statistics-created-at'
export const DOCUMENT_STATISTICS_CREATED_AT_MAX_ENTRIES = 500

interface CreatedAtEntry {
  createdAt: number
  lastSeenAt: number
}

type CreatedAtStore = Record<string, CreatedAtEntry>

const isValidTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

const loadCreatedAtStore = (): CreatedAtStore => {
  try {
    const raw = localStorage.getItem(DOCUMENT_STATISTICS_CREATED_AT_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const store: CreatedAtStore = {}
    for (const [pathname, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') continue
      const { createdAt, lastSeenAt } = entry as Partial<CreatedAtEntry>
      if (isValidTimestamp(createdAt)) {
        store[pathname] = {
          createdAt,
          lastSeenAt: isValidTimestamp(lastSeenAt) ? lastSeenAt : createdAt
        }
      }
    }
    return store
  } catch {
    return {}
  }
}

export const loadCreatedAt = (pathname: string): number | null =>
  loadCreatedAtStore()[pathname]?.createdAt ?? null

export const rememberCreatedAt = (
  pathname: string,
  createdAt: number,
  options: { now?: number; replace?: boolean } = {}
): number | null => {
  if (!pathname || !isValidTimestamp(createdAt)) return null
  const store = loadCreatedAtStore()
  const existing = store[pathname]?.createdAt
  // Earliest wins, unless the caller proved the remembered value belongs to
  // a different file that used to live at this path.
  const resolved =
    !options.replace && isValidTimestamp(existing) ? Math.min(existing, createdAt) : createdAt
  store[pathname] = { createdAt: resolved, lastSeenAt: options.now ?? Date.now() }

  const pathnames = Object.keys(store)
  if (pathnames.length > DOCUMENT_STATISTICS_CREATED_AT_MAX_ENTRIES) {
    pathnames
      .sort((a, b) => store[a]!.lastSeenAt - store[b]!.lastSeenAt)
      .slice(0, pathnames.length - DOCUMENT_STATISTICS_CREATED_AT_MAX_ENTRIES)
      .forEach((stale) => delete store[stale])
  }

  try {
    localStorage.setItem(DOCUMENT_STATISTICS_CREATED_AT_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // As above: without storage the date still resolves for this session,
    // it just is not remembered across restarts.
  }
  return resolved
}
