// Pure language/direction helpers shared by main, preload and the sandboxed
// renderer. Keep this module free of Node imports (`fs`, `path`, `process`) so
// importing it in the renderer never evaluates Node APIs.

export const SUPPORTED_LANGUAGES = [
  'en',
  'zh-CN',
  'zh-TW',
  'es',
  'fr',
  'de',
  'it',
  'ja',
  'ko',
  'nl',
  'pl',
  'pt',
  'tr',
  'ru'
] as const

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

export type LanguageDirection = 'ltr' | 'rtl'

// Primary language subtags that use a right-to-left script. Keep this explicit
// instead of relying on Intl.Locale textInfo, which is missing on older ICU builds.
const RTL_LANGUAGES: ReadonlySet<string> = new Set([
  'ar',
  'arc',
  'ckb',
  'dv',
  'fa',
  'he',
  'iw',
  'ps',
  'sd',
  'ug',
  'ur',
  'yi'
])

/** Writing direction for a UI language tag such as `ar`, `ar-SA` or `fa-IR`. */
function getLanguageDirection(language: string): LanguageDirection {
  if (!language) return 'ltr'
  const primary = language.trim().replace('_', '-').split('-')[0]?.toLowerCase() ?? ''
  return RTL_LANGUAGES.has(primary) ? 'rtl' : 'ltr'
}

function isRtlLanguage(language: string): boolean {
  return getLanguageDirection(language) === 'rtl'
}

function getSupportedLanguages(): string[] {
  return [...SUPPORTED_LANGUAGES]
}

function isLanguageSupported(language: string): boolean {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language)
}

/**
 * Maps a system locale (e.g. `zh`, `zh-HK`, `pt-PT`) to a supported language
 * code: exact match first, then any supported language with the same primary
 * subtag. Returns null when nothing matches, including for an empty locale —
 * `app.getLocale()` returns an empty string before the app is ready, and an
 * empty primary subtag would otherwise match every entry.
 */
function matchSupportedLanguage(locale: string): string | null {
  if (!locale) {
    return null
  }
  if (isLanguageSupported(locale)) {
    return locale
  }
  const primarySubtag = locale.split('-')[0].toLowerCase()

  // The zh family splits by script rather than region: traditional characters
  // are used in TW, HK and MO (zh-Hant), everything else is simplified.
  if (primarySubtag === 'zh') {
    const secondSubtag = (locale.split('-')[1] ?? '').toLowerCase()
    return ['tw', 'hk', 'mo', 'hant'].includes(secondSubtag) ? 'zh-TW' : 'zh-CN'
  }

  return (
    getSupportedLanguages().find(lang => lang.split('-')[0].toLowerCase() === primarySubtag) ??
    null
  )
}

export {
  getLanguageDirection,
  isRtlLanguage,
  getSupportedLanguages,
  isLanguageSupported,
  matchSupportedLanguage
}
