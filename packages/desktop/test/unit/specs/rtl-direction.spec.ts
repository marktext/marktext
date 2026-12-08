import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getTextDirection, observeRtlContent } from '@/util/rtl'

const settleMutations = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('getTextDirection', () => {
  it('detects Persian and Arabic-script text as RTL', () => {
    expect(getTextDirection('سلام دنیا')).toBe('rtl')
    expect(getTextDirection('مرحبا')).toBe('rtl')
  })

  it('detects Latin text as LTR', () => {
    expect(getTextDirection('Hello world')).toBe('ltr')
  })

  it('prefers RTL when a block mixes Persian and Latin text', () => {
    expect(getTextDirection('نسخه MarkText')).toBe('rtl')
  })

  it('does not infer a direction from digits or punctuation alone', () => {
    expect(getTextDirection('123 - 456 !?')).toBeNull()
  })
})

describe('observeRtlContent', () => {
  let root: HTMLDivElement
  let stop: (() => void) | undefined

  beforeEach(() => {
    root = document.createElement('div')
    root.className = 'mu-editor'
    root.innerHTML = [
      '<div class="mu-container">',
      '<p id="persian">متن فارسی برای آزمایش</p>',
      '<h1 id="persian-heading">عنوان فارسی</h1>',
      '<h2 id="english">A heading in English</h2>',
      '<p id="mixed">راست‌چین <code>const message = "سلام"</code></p>',
      '<p id="code-only"><code>سلام</code></p>',
      '<blockquote id="quote"><p>نقل‌قول فارسی</p></blockquote>',
      '<ul id="list">',
      '<li id="persian-item"><p>مورد فارسی</p><ul><li id="nested-english">Nested English item</li></ul></li>',
      '</ul>',
      '<table><tbody><tr>',
      '<th id="header-cell" data-align="none">سرستون فارسی</th>',
      '<td id="default-cell" data-align="none">سلول فارسی</td>',
      '<td id="explicit-cell" data-align="left">Left-aligned cell</td>',
      '</tr></tbody></table>',
      '<figure class="mu-math-block"><p id="math-content">متن فرمول</p></figure>',
      '<figure class="mu-code-block"><p id="code-block-content">متن کد</p></figure>',
      '<p id="explicit-direction" dir="ltr">متن فارسی با جهت صریح</p>',
      '</div>',
      '<p id="outside">متن فارسی خارج از محتوای سند</p>'
    ].join('')
    document.body.append(root)
  })

  afterEach(() => {
    stop?.()
    stop = undefined
    root.remove()
  })

  it('marks Persian, English, mixed, list, quote, and table blocks independently', () => {
    stop = observeRtlContent(root)

    const direction = (id: string) =>
      root.querySelector('#' + id)?.getAttribute('data-marktext-auto-dir')

    expect(direction('persian')).toBe('rtl')
    expect(direction('persian-heading')).toBe('rtl')
    expect(direction('english')).toBe('ltr')
    expect(direction('mixed')).toBe('rtl')
    expect(direction('code-only')).toBeNull()
    expect(direction('quote')).toBe('rtl')
    expect(direction('list')).toBe('rtl')
    expect(direction('persian-item')).toBe('rtl')
    expect(direction('nested-english')).toBe('ltr')
    expect(direction('header-cell')).toBe('rtl')
    expect(direction('default-cell')).toBe('rtl')
    expect(direction('explicit-cell')).toBe('ltr')
    expect(direction('math-content')).toBeNull()
    expect(direction('code-block-content')).toBeNull()
    expect(direction('explicit-direction')).toBeNull()
    expect(direction('outside')).toBeNull()
  })

  it('updates direction after text edits and newly inserted blocks', async () => {
    stop = observeRtlContent(root)

    const paragraph = root.querySelector('#persian') as HTMLParagraphElement
    paragraph.textContent = 'Updated English paragraph'
    await settleMutations()
    expect(paragraph.getAttribute('data-marktext-auto-dir')).toBe('ltr')

    paragraph.textContent = 'متن فارسی جدید'
    await settleMutations()
    expect(paragraph.getAttribute('data-marktext-auto-dir')).toBe('rtl')

    const added = document.createElement('p')
    added.id = 'added'
    added.textContent = 'پاراگراف تازه'
    root.querySelector('.mu-container')?.append(added)
    await settleMutations()
    expect(added.getAttribute('data-marktext-auto-dir')).toBe('rtl')
  })

  it('re-evaluates enclosing list direction when a child paragraph changes', async () => {
    stop = observeRtlContent(root)

    const list = root.querySelector('#list') as HTMLUListElement
    const item = root.querySelector('#persian-item') as HTMLLIElement
    const paragraph = item.querySelector('p') as HTMLParagraphElement

    paragraph.textContent = 'English list item'
    await settleMutations()

    expect(item.getAttribute('data-marktext-auto-dir')).toBe('ltr')
    expect(list.getAttribute('data-marktext-auto-dir')).toBe('ltr')
  })

  it('removes managed attributes and disconnects when stopped', async () => {
    stop = observeRtlContent(root)
    expect(root.querySelector('[data-marktext-auto-dir="rtl"]')).not.toBeNull()

    stop()
    stop = undefined

    expect(root.querySelector('[data-marktext-auto-dir]')).toBeNull()

    const added = document.createElement('p')
    added.textContent = 'متن فارسی بعد از توقف'
    root.querySelector('.mu-container')?.append(added)
    await settleMutations()

    expect(added.hasAttribute('data-marktext-auto-dir')).toBe(false)
  })
})
