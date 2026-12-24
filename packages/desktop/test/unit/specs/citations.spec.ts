import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import en from '../../../static/locales/en.json'
import Citations from '@/components/editorWithTabs/citations.vue'
import { citationFiles, enableCitations, enabledCitations, yamlHeader } from '@/citations/files'
import { renderArticleCitations } from '@/citations/render'
import { citationOptions, renderCitations } from 'main_renderer/utils/citations'
import pandoc, { getPandocReader, getReaderExtensions } from 'main_renderer/utils/pandoc'
import type { CitationFiles } from '@shared/types/pandoc'

const doc = {
  pathname: path.resolve('papers/example.Rmd'),
  markdown: '---\nbibliography: [refs.bib, "other file.json"]\ncsl: style.csl\n---\n[@key]'
}

beforeEach(() => {
  vi.stubGlobal('path', path)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('resolves paths from the document and scopes approval to the tab and file list', () => {
  const files = citationFiles(doc)
  expect(files).toEqual({
    bibliography: [path.resolve('papers/refs.bib'), path.resolve('papers/other file.json')],
    csl: path.resolve('papers/style.csl')
  })
  const tab = { ...doc }
  expect(enabledCitations(tab)).toBeUndefined()
  enableCitations(tab, files)
  tab.markdown += ' more text'
  expect(enabledCitations(tab)).toEqual(files)
  expect(enabledCitations({ ...tab })).toBeUndefined()
  tab.markdown = tab.markdown.replace('refs.bib', 'other.bib')
  expect(enabledCitations(tab)).toBeUndefined()
})

it('keeps an absolute path and does not read metadata in prose or damaged YAML', () => {
  const file = path.resolve('library.bib')
  const markdown = '---\nbibliography: ' + JSON.stringify(file) + '\n...\n@key'
  expect(citationFiles({ markdown })).toEqual({ bibliography: [file] })
  expect(citationFiles({ markdown: 'body\n' + markdown })).toBeUndefined()
  expect(citationFiles({ markdown: '---\nbibliography: [\n---\n' })).toBeUndefined()
})

it.each(['https://example.org/refs.bib', '//server/share/a.bib', 'untitled.bib', path.resolve('private.txt')])(
  'rejects non-local or invalid files before running Pandoc: %s', async file => {
    await expect(citationOptions({ bibliography: [file] })).rejects.toThrow()
  }
)

it('waits for approval and drops a stale preview after a path change', async() => {
  let complete: (value: string) => void = () => {}
  const pending = new Promise<string>(resolve => { complete = resolve })
  const invoke = vi.fn().mockReturnValue(pending)
  vi.stubGlobal('electron', { ipcRenderer: { invoke } })
  const tab = reactive({ ...doc })
  const root = document.createElement('div')
  root.innerHTML = '<span class="mu-plain-text"><span class="mu-citation">[@key]</span></span>'
  const host = document.createElement('div')
  document.body.append(root, host)
  const app = createApp({ render: () => h(Citations, { root, doc: tab }) })
  app.use(createI18n({ legacy: false, locale: 'en', messages: { en } }))
  try {
    app.mount(host)
    expect(invoke).not.toHaveBeenCalled()
    host.querySelector('button')?.click()
    await nextTick()
    expect(invoke).toHaveBeenCalledWith('mt::pandoc::citations', citationFiles(tab), ['[@key]'])
    tab.markdown = tab.markdown.replace('refs.bib', 'changed.bib')
    await nextTick()
    complete('<p><span class="citation">Old author</span></p><div class="references">Old book</div>')
    await pending
    await nextTick()
    expect(root.querySelector('[data-cite-label], .citation-references')).toBeNull()
    expect(enabledCitations(tab)).toBeUndefined()
    expect(invoke).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
    root.remove()
    host.remove()
  }
})

it('sanitizes citeproc output and leaves links, code, and unknown keys alone', async() => {
  const invoke = vi.fn().mockResolvedValue(
    '<p><span class="citation"><em>Author</em><img src="file:///a"></span></p>' +
    '<p><span class="citation">(<strong>missing?</strong>)</span></p>' +
    '<div class="references"><script>bad()</script>Book</div>'
  )
  vi.stubGlobal('electron', { ipcRenderer: { invoke } })
  const html = await renderArticleCitations(
    '<p>[@key] [@missing] <code>@code</code> <a>@link</a></p>', { bibliography: [] }, 'References'
  )
  expect(invoke.mock.calls[0][2]).toEqual(['[@key]', '[@missing]'])
  expect(html).toContain('<em>Author</em>')
  expect(html).toContain('[@missing]')
  expect(html).toContain('<h2>References</h2>')
  expect(html).not.toMatch(/<script|<img/)
})

describe.skipIf(spawnSync('pandoc', ['--version']).status !== 0)('installed Pandoc', () => {
  it('formats a cluster, a narrative citation and a bibliography with a local file', async() => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mt citations '))
    try {
      const bib = path.join(dir, 'library file.bib')
      writeFileSync(bib, '@book{key, author={Darwin, Charles}, title={Example}, year=1859}')
      const files: CitationFiles = { bibliography: [bib] }
      const html = await renderCitations(files, ['[@key]', '@key [p. 20]'])
      expect(html).toContain('Darwin 1859')
      expect(html).toContain('Darwin (1859, 20)')
      expect(html).toContain('ref-key')
      const csl = path.join(dir, 'numbers.csl')
      writeFileSync(csl, [
        '<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text">',
        '<info><title>Test</title><id>test</id><updated>2025-01-01T00:00:00+00:00</updated></info>',
        '<citation><layout prefix="[" suffix="]"><text variable="citation-number"/></layout></citation>',
        '<bibliography><layout><text variable="title"/></layout></bibliography></style>'
      ].join(''))
      const numbered = await renderCitations({ ...files, csl }, ['[@key]', '[@key]'])
      expect(numbered.match(/>\[1\]</g)).toHaveLength(2)
      expect(numbered.match(/id="ref-key"/g)).toHaveLength(1)
      const reader = getPandocReader({ citations: true, superSubScript: false }, await getReaderExtensions())
      const output = path.join(dir, 'out.html')
      await pandoc.toFile('html', output, doc.markdown.replace(yamlHeader, ''), {
        reader, citationArgs: await citationOptions(files)
      })
      expect(readFileSync(output, 'utf8')).toContain('ref-key')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
