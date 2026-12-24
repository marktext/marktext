import { citationRanges } from '@muyajs/core/utils/citations'
import type { CitationFiles } from '@shared/types/pandoc'
import DOMPurify from 'dompurify'

export async function formatCitations(files: CitationFiles, clusters: string[]) {
  if (!clusters.length) return { labels: [], references: null }
  const html = await window.electron.ipcRenderer.invoke('mt::pandoc::citations', files, clusters)
  if (!html) return null
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['div', 'span', 'p', 'i', 'em', 'strong', 'b', 'sub', 'sup', 'small', 'br'],
    ALLOWED_ATTR: ['class'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })
  const entries = Array.from(fragment.children).filter(el => el.tagName === 'P')
  const labels = entries.map(entry => {
    const cite = entry.querySelector('.citation')
    // Citeproc puts an unresolved key in bold with a trailing question mark.
    // Keep the original cluster editable instead of publishing a partial label.
    const missing = Array.from(entry.querySelectorAll('strong')).some(el => el.textContent?.endsWith('?'))
    return missing ? null : cite
  })
  if (labels.length !== clusters.length) return null
  const references = fragment.querySelector('.references')
  return { labels, references }
}

export async function renderArticleCitations(article: string, files: CitationFiles, heading: string): Promise<string> {
  const template = document.createElement('template')
  template.innerHTML = article
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  const matches: { node: Text; start: number; end: number }[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || node.parentElement?.closest('a, code, pre, script, style, svg, math, .katex')) continue
    for (const range of citationRanges(node.data)) matches.push({ node, ...range })
  }
  if (!matches.length) return article

  const clusters = matches.map(({ node, start, end }) => node.data.slice(start, end))
  const result = await formatCitations(files, clusters)
  if (!result) throw new Error('Pandoc could not format citations')
  for (let i = matches.length - 1; i >= 0; i--) {
    const label = result.labels[i]
    if (!label) continue
    const { node, start, end } = matches[i]
    node.splitText(end)
    node.splitText(start).replaceWith(label)
  }
  if (result.references) {
    const title = document.createElement('h2')
    title.textContent = heading
    template.content.append(title, result.references)
  }
  return template.innerHTML
}
