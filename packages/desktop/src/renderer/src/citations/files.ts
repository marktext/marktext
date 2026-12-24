import { parse } from 'yaml'
import type { CitationFiles } from '@shared/types/pandoc'

interface Document {
  markdown: string
  pathname?: string | null
}

export const yamlHeader = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/

export function citationFiles({ markdown, pathname }: Document): CitationFiles | undefined {
  if (!markdown.startsWith('---')) return
  const match = yamlHeader.exec(markdown)
  if (!match || !match[1].includes('bibliography')) return
  let meta: { bibliography?: unknown; csl?: unknown } | null
  try {
    meta = parse(match[1], { maxAliasCount: 0 })
  } catch {
    return
  }
  if (!meta?.bibliography) return
  const resolve = (value: string) => {
    if (window.path.isAbsolute(value) || !pathname || /^\w+:/.test(value)) return value
    return window.path.join(window.path.dirname(pathname), value)
  }
  const paths: unknown[] = Array.isArray(meta.bibliography) ? meta.bibliography : [meta.bibliography]
  if (!paths.length || !paths.every((file): file is string => typeof file === 'string' && !!file)) return
  return {
    bibliography: paths.map(resolve),
    ...(typeof meta.csl === 'string' && meta.csl ? { csl: resolve(meta.csl) } : {})
  }
}

// Enabling a preview authorizes just this tab and these files. Recheck on
// export as well, since the last edit can still be waiting for a repaint.
const approved = new WeakMap<Document, string>()

export function enableCitations(doc: Document, files?: CitationFiles): void {
  if (files) approved.set(doc, JSON.stringify(files))
  else approved.delete(doc)
}

export function enabledCitations(doc: Document): CitationFiles | undefined {
  if (!approved.has(doc)) return
  const files = citationFiles(doc)
  return approved.get(doc) === JSON.stringify(files) ? files : undefined
}
