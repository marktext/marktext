import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { createI18n } from 'vue-i18n'
import FilePathButton from '@/components/titleBar/filePathButton.vue'
import en from '../../../static/locales/en.json'

const fullPath = 'C:\\研究\\数据库\\项目 A\\12 月\\日志 #1.md'
const pathname = ref(fullPath)
const writeText = vi.fn<(value: string) => Promise<boolean>>()
const showItemInFolder = vi.fn<(value: string) => void>()
let app: App
let button: HTMLButtonElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('electron', { clipboard: { writeText }, shell: { showItemInFolder } })
  pathname.value = fullPath
  writeText.mockResolvedValue(true)
  app = createApp({
    setup: () => () => h(FilePathButton, { pathname: pathname.value }, () => '日志 #1.md')
  })
  app.use(createI18n({ legacy: false, locale: 'en', messages: { en } }))
  const root = document.createElement('div')
  document.body.append(root)
  app.mount(root)
  const control = root.querySelector('button')
  if (!control) throw new Error('Expected a path button')
  button = control
})

afterEach(() => {
  app.unmount()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const status = () => document.querySelector('[role="status"]')?.textContent

describe('custom Windows title bar file path', () => {
  it('copies the entire unquoted native path and briefly confirms it', async() => {
    expect(button.title).toContain(fullPath)
    button.click()
    await vi.advanceTimersByTimeAsync(1)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(fullPath)
    expect(showItemInFolder).not.toHaveBeenCalled()
    expect(status()).toBe(en.titleBar.pathCopied)
    await vi.advanceTimersByTimeAsync(1500)
    expect(status()).toBe('')
  })

  it('reveals the file itself on right-click and leaves the clipboard alone', () => {
    const event = new MouseEvent('contextmenu', { cancelable: true, button: 2 })
    button.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith(fullPath)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('ignores late clipboard results after switching files and reads the new path', async() => {
    let resolveWrite: ((ok: boolean) => void) | undefined
    writeText.mockReturnValueOnce(new Promise(resolve => { resolveWrite = resolve }))
    button.click()
    pathname.value = '\\\\host\\share\\文档.md'
    await nextTick()
    resolveWrite?.(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(status()).toBe('')
    button.dispatchEvent(new MouseEvent('contextmenu'))
    expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith(pathname.value)
  })

  it('shows failure instead of success when clipboard access fails', async() => {
    writeText.mockRejectedValueOnce(new Error('busy'))
    button.click()
    await vi.advanceTimersByTimeAsync(1)
    expect(status()).toBe(en.titleBar.pathCopyFailed)
  })

  it('does not pass an empty path to the operating system', async() => {
    pathname.value = ''
    await nextTick()
    button.click()
    button.dispatchEvent(new MouseEvent('contextmenu'))
    expect(writeText).not.toHaveBeenCalled()
    expect(showItemInFolder).not.toHaveBeenCalled()
  })
})
