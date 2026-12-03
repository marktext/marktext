import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMarkdownFile } from 'common/filesystem/paths'
import {
  loadMarkdownFile,
  normalizeCliMarkdownPath,
  normalizeMarkdownPath
} from 'main_renderer/filesystem/markdown'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))
vi.mock('electron-log', () => ({ default: { error: vi.fn() } }))

const directories: string[] = []
const tempDirectory = () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'marktext-6172-'))
  directories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

// File symlinks need extra privileges on Windows; the reported failure is Linux.
describe.skipIf(process.platform === 'win32')('markdown symlink targets (#6172)', () => {
  it('opens a markdown-named symlink whose target has no markdown extension', async() => {
    const directory = tempDirectory()
    const target = path.join(directory, '84f202db053075cdd0c2317b330c9cfb92011f86')
    const link = path.join(directory, 'README.md')
    writeFileSync(target, '# Hello from the blob\n')
    symlinkSync(path.basename(target), link)

    expect(isMarkdownFile(target)).toBe(false)
    expect(isMarkdownFile(link)).toBe(true)
    expect(normalizeMarkdownPath(link)).toEqual({ isDir: false, path: target })
    const opened = normalizeCliMarkdownPath(link)
    expect(opened).toEqual({ isDir: false, path: target })
    if (!opened) throw new Error('expected the symlink to be accepted')

    const document = await loadMarkdownFile(opened.path, 'lf')
    expect(document.markdown).toBe('# Hello from the blob\n')
    expect(document.filename).toBe(path.basename(target))
  })

  it('resolves a markdown-named symlink whose target is outside its directory', () => {
    const directory = tempDirectory()
    const target = path.join(directory, 'blobs', '84f202db053075cdd0c2317b330c9cfb92011f86')
    const link = path.join(directory, 'snapshot', 'README.MD')
    mkdirSync(path.dirname(target), { recursive: true })
    mkdirSync(path.dirname(link), { recursive: true })
    writeFileSync(target, 'outside')
    symlinkSync(path.join('..', 'blobs', path.basename(target)), link)

    expect(isMarkdownFile(link)).toBe(true)
    expect(normalizeCliMarkdownPath(link)).toEqual({ isDir: false, path: target })
  })

  it('rejects a symlink with no markdown extension when the target has none either', () => {
    const directory = tempDirectory()
    const target = path.join(directory, '84f202db053075cdd0c2317b330c9cfb92011f86')
    const link = path.join(directory, 'README')
    writeFileSync(target, 'plain')
    symlinkSync(path.basename(target), link)

    expect(isMarkdownFile(link)).toBe(false)
    expect(normalizeCliMarkdownPath(link)).toBeNull()
    expect(normalizeMarkdownPath(link)).toBeNull()
  })

  it('still accepts a symlink with no markdown extension when the target file has one', () => {
    const directory = tempDirectory()
    const target = path.join(directory, 'notes.md')
    const link = path.join(directory, 'alias')
    writeFileSync(target, 'notes')
    symlinkSync(path.basename(target), link)

    expect(isMarkdownFile(link)).toBe(true)
    expect(normalizeCliMarkdownPath(link)).toEqual({ isDir: false, path: target })
  })

  it('does not treat a markdown-named symlink to a directory as a markdown file', () => {
    const directory = tempDirectory()
    const target = path.join(directory, 'folder')
    const link = path.join(directory, 'README.md')
    mkdirSync(target)
    symlinkSync(path.basename(target), link)

    expect(isMarkdownFile(link)).toBe(false)
    expect(normalizeCliMarkdownPath(link)).toEqual({ isDir: true, path: target })
  })

  it('does not turn a broken markdown-named symlink into an empty new file', () => {
    const link = path.join(tempDirectory(), 'README.md')
    symlinkSync('missing-blob', link)

    expect(isMarkdownFile(link)).toBe(false)
    expect(normalizeCliMarkdownPath(link)).toBeNull()
    expect(normalizeMarkdownPath(link)).toBeNull()
  })
})
