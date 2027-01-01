import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { CitationFiles } from '@shared/types/pandoc'
import { resolvePandocCommand } from './pandoc'

async function localFile(file: string, extension: RegExp): Promise<string> {
  if (!path.isAbsolute(file) || /^[\\/]{2}/.test(file) || !extension.test(path.extname(file))) {
    throw new Error('Expected a local bibliography or CSL file')
  }
  const info = await stat(file)
  if (!info.isFile()) throw new Error('Expected a regular file')
  return file
}

export async function citationOptions({ bibliography, csl }: CitationFiles): Promise<string[]> {
  if (!Array.isArray(bibliography) || !bibliography.length) throw new Error('No bibliography')
  const args = ['--citeproc']
  for (const file of bibliography) {
    const source = await localFile(file, /^\.(?:bib|bibtex|json|ya?ml)$/i)
    args.push('--bibliography=' + source)
  }
  if (csl) {
    const style = await localFile(csl, /^\.csl$/i)
    args.push('--csl=' + style)
  }
  return args
}

// Isolate the clusters from document metadata, raw HTML and TeX. Processing
// them together keeps disambiguation and numeric styles in document order.
export async function renderCitations(files: CitationFiles, clusters: string[]): Promise<string> {
  const { command } = await resolvePandocCommand()
  if (!command) throw new Error('Pandoc not found')
  const options = await citationOptions(files)
  const args = ['--sandbox', '-f', 'markdown-raw_html-raw_tex-yaml_metadata_block', '-t', 'html',
    '--wrap=none', ...options]
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024
    }, (error, output) => {
      if (error) reject(error)
      else resolve(output)
    })
    child.stdin?.on('error', reject)
    child.stdin?.end(clusters.join('\n\n'))
  })
}
