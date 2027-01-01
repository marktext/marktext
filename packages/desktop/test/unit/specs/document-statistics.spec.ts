import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DOCUMENT_STATISTICS_CREATED_AT_MAX_ENTRIES,
  DOCUMENT_STATISTICS_CREATED_AT_STORAGE_KEY,
  DOCUMENT_STATISTICS_METRIC_STORAGE_KEY,
  loadCreatedAt,
  loadStatMetric,
  rememberCreatedAt,
  saveStatMetric
} from '@/components/titleBar/documentStatisticsPersistence'
import {
  formatCount,
  formatCountPair,
  formatTimestamp,
  resolveCreatedAt,
  resolveRefreshedCreatedAt
} from '@/components/titleBar/documentStatisticsFormat'

describe('document statistics persistence', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('defaults to words when no metric was saved', () => {
    expect(loadStatMetric()).toBe('word')
  })

  it('round-trips the selected metric through localStorage', () => {
    saveStatMetric('character')
    expect(localStorage.getItem(DOCUMENT_STATISTICS_METRIC_STORAGE_KEY)).toBe('character')
    expect(loadStatMetric()).toBe('character')
  })

  it('falls back to words for an unsupported stored value', () => {
    localStorage.setItem(DOCUMENT_STATISTICS_METRIC_STORAGE_KEY, 'lines')
    expect(loadStatMetric()).toBe('word')
  })

  it('does not throw when storage access fails', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('storage unavailable')
    })

    expect(() => loadStatMetric()).not.toThrow()
    expect(loadStatMetric()).toBe('word')
  })
})

describe('document creation time persistence', () => {
  const created = Date.UTC(2025, 0, 1)
  const saved = Date.UTC(2026, 0, 1)

  beforeEach(() => {
    localStorage.clear()
  })

  it('keeps the earliest birthtime for a path across saves and tab switches', () => {
    rememberCreatedAt('/notes/a.md', created)
    rememberCreatedAt('/notes/b.md', saved)
    // Switching back to A after an atomic save: the stat now reports the
    // save time as birthtime, but the remembered date must win.
    expect(rememberCreatedAt('/notes/a.md', saved)).toBe(created)
    expect(loadCreatedAt('/notes/a.md')).toBe(created)
    expect(loadCreatedAt('/notes/b.md')).toBe(saved)
  })

  it('remembers the creation time across restarts', () => {
    rememberCreatedAt('/notes/a.md', created)
    // A restart only loses in-memory state; localStorage is read again.
    expect(loadCreatedAt('/notes/a.md')).toBe(created)
  })

  it('has no remembered date for a Save As target until it is observed', () => {
    rememberCreatedAt('/notes/a.md', created)
    expect(loadCreatedAt('/notes/a-copy.md')).toBeNull()
    expect(rememberCreatedAt('/notes/a-copy.md', saved)).toBe(saved)
    expect(loadCreatedAt('/notes/a.md')).toBe(created)
  })

  it('can replace a remembered date proven to belong to another file', () => {
    rememberCreatedAt('/notes/a.md', saved)
    expect(rememberCreatedAt('/notes/a.md', created, { replace: true })).toBe(created)
    expect(loadCreatedAt('/notes/a.md')).toBe(created)
  })

  it('ignores corrupt or invalid stored data', () => {
    localStorage.setItem(DOCUMENT_STATISTICS_CREATED_AT_STORAGE_KEY, 'not json')
    expect(loadCreatedAt('/notes/a.md')).toBeNull()
    localStorage.setItem(
      DOCUMENT_STATISTICS_CREATED_AT_STORAGE_KEY,
      JSON.stringify({ '/notes/a.md': { createdAt: 'yesterday' } })
    )
    expect(loadCreatedAt('/notes/a.md')).toBeNull()
    expect(rememberCreatedAt('/notes/a.md', Number.NaN)).toBeNull()
    expect(loadCreatedAt('/notes/a.md')).toBeNull()
  })

  it('does not throw when storage access fails', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('storage unavailable')
    })
    expect(rememberCreatedAt('/notes/a.md', created)).toBe(created)
  })

  it('keeps the in-memory date on the next refresh when storage writes fail', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    try {
      // First refresh: the file still has its original birthtime, but
      // remembering it fails, so storage stays empty.
      const first = resolveRefreshedCreatedAt(
        loadCreatedAt('/notes/a.md'),
        null,
        created,
        created
      )
      expect(first.createdAt).toBe(created)
      rememberCreatedAt('/notes/a.md', first.createdAt!)
      expect(loadCreatedAt('/notes/a.md')).toBeNull()

      // An atomic save replaces the file, so the next refresh stats a
      // birthtime of the save time. Storage still has nothing, so the
      // date already shown (the previous in-memory fileInfo) is the only
      // record of the original creation time and must win.
      const second = resolveRefreshedCreatedAt(
        loadCreatedAt('/notes/a.md'),
        first.createdAt,
        saved,
        saved
      )
      expect(second.knownCreatedAt).toBe(created)
      expect(second.createdAt).toBe(created)
      expect(rememberCreatedAt('/notes/a.md', second.createdAt!)).toBe(created)
    } finally {
      setItem.mockRestore()
    }
  })

  it('bounds the store by evicting the least recently seen paths', () => {
    for (let i = 0; i <= DOCUMENT_STATISTICS_CREATED_AT_MAX_ENTRIES; i++) {
      rememberCreatedAt(`/notes/${i}.md`, created, { now: created + i })
    }
    expect(loadCreatedAt('/notes/0.md')).toBeNull()
    expect(loadCreatedAt(`/notes/${DOCUMENT_STATISTICS_CREATED_AT_MAX_ENTRIES}.md`)).toBe(created)
  })
})

describe('document statistics formatting', () => {
  it('puts the selection before the document count', () => {
    expect(formatCountPair(5, 3, 'en')).toBe('3 / 5')
  })

  it('omits the selection when there is no selection', () => {
    expect(formatCountPair(5, undefined, 'en')).toBe('5')
  })

  it('localizes number grouping', () => {
    expect(formatCount(1024, 'en')).toBe('1,024')
    expect(formatCount(1024, 'de')).toBe('1.024')
  })

  it('keeps the earliest creation time across atomic saves', () => {
    const created = Date.UTC(2025, 0, 1)
    const saved = Date.UTC(2026, 0, 1)
    // birthtime after an atomic save is the save time, not the creation time
    expect(resolveCreatedAt(created, saved, saved)).toBe(created)
    expect(resolveCreatedAt(null, created)).toBe(created)
    expect(resolveCreatedAt(created, 0)).toBe(created)
    expect(resolveCreatedAt(null, 0)).toBeNull()
    expect(resolveCreatedAt(undefined, Number.NaN)).toBeNull()
  })

  it('distrusts a remembered date later than the last modification', () => {
    const created = Date.UTC(2025, 0, 1)
    const modified = Date.UTC(2025, 5, 1)
    const rememberedFromAnotherFile = Date.UTC(2026, 0, 1)
    expect(resolveCreatedAt(rememberedFromAnotherFile, created, modified)).toBe(created)
  })

  it('formats a valid timestamp and rejects unavailable values', () => {
    const formatted = formatTimestamp(Date.UTC(2026, 9, 19, 10, 23), 'en')
    expect(formatted).toContain('2026')
    expect(formatTimestamp(0, 'en')).toBeNull()
    expect(formatTimestamp(Number.NaN, 'en')).toBeNull()
  })
})
