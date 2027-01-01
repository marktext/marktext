import fs from 'fs'
import path from 'path'
import {
  getLanguageDirection,
  isRtlLanguage,
  getSupportedLanguages,
  isLanguageSupported,
  matchSupportedLanguage,
  type LanguageDirection
} from './language'

export type Translations = Record<string, unknown>
export type { LanguageDirection }
export { getLanguageDirection, isRtlLanguage, isLanguageSupported, matchSupportedLanguage }

let translationsCache: Record<string, Translations> = {}

// Locale directory for raw and minified translations; main configures it during startup.
let localesDirectory = path.join(process.cwd(), 'static', 'locales')

/**
 * Sets where the locale files are read from. Translations already read are
 * dropped so the next lookup uses the new directory.
 */
function setLocalesDirectory(directory: string): void {
  localesDirectory = directory
  translationsCache = {}
}

/**
 * Loads the translation file for the specified language. Falls back to English
 * on error; returns null if even the English fallback can't be loaded.
 */
function loadTranslations(language: string): Translations | null {
  if (translationsCache[language]) {
    return translationsCache[language]
  }

  try {
    // Prefer the minified file, which every packaged build ships, but fall back
    // to the raw .json so a checkout works without running minify-locales.
    const minPath = path.join(localesDirectory, `${language}.min.json`)
    const rawPath = path.join(localesDirectory, `${language}.json`)
    const localePath = fs.existsSync(minPath) ? minPath : rawPath

    if (!fs.existsSync(localePath)) {
      throw new Error(`Translation file not found for language: ${language}`)
    }

    const content = fs.readFileSync(localePath, 'utf8')

    const translationData: Translations = JSON.parse(content)

    translationsCache[language] = translationData
    return translationData
  } catch (error) {
    console.error('Error loading translation:', error)
    if (language !== 'en') {
      return loadTranslations('en')
    }
    return null
  }
}

/**
 * Gets the translated text. Supports dot-separated nested keys; substitutes
 * `{param}` tokens with values from the optional `params` map.
 */
function getTranslation(
  key: string,
  language: string = 'en',
  params: Record<string, string | number> = {}
): string {
  const translations = loadTranslations(language)

  if (!translations) {
    return key
  }

  const keys = key.split('.')
  let probe: unknown = translations

  for (const segment of keys) {
    if (probe && typeof probe === 'object' && segment in (probe as Record<string, unknown>)) {
      probe = (probe as Record<string, unknown>)[segment]
    } else {
      return key
    }
  }

  if (typeof probe !== 'string') {
    return key
  }

  let result = probe
  for (const [param, replacement] of Object.entries(params)) {
    result = result.replace(new RegExp(`\\{${param}\\}`, 'g'), () => String(replacement))
  }

  return result
}

function clearCache(): void {
  translationsCache = {}
}

function getAllTranslations(language: string): Translations | null {
  return loadTranslations(language)
}

export {
  getTranslation,
  getSupportedLanguages,
  clearCache,
  getAllTranslations,
  loadTranslations,
  setLocalesDirectory
}
