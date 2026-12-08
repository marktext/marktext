const DIRECTION_ATTRIBUTE = 'data-marktext-auto-dir'

const RTL_TEXT = /[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/
const LTR_TEXT = /[A-Za-z]/

const BLOCK_SELECTOR = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'ul',
  'ol',
  'li',
  'th',
  'td',
  'dt',
  'dd',
  'figcaption'
].join(',')

const EXCLUDED_BLOCK_SELECTOR = [
  'pre',
  'code',
  '.mu-code-block',
  '.mu-frontmatter',
  '.mu-html-block',
  '.mu-html-container',
  '.mu-math-block',
  '.mu-math-container',
  '.mu-diagram-block',
  '.mu-diagram-container'
].join(',')

const EXCLUDED_TEXT_SELECTOR = [
  'pre',
  'code',
  '.mu-code-block',
  '.mu-frontmatter',
  '.mu-html-block',
  '.mu-html-container',
  '.mu-math-block',
  '.mu-math-container',
  '.mu-math-preview',
  '.mu-diagram-block',
  '.mu-diagram-container',
  '.mu-math',
  '.mu-ruby',
  '.mu-inline-image',
  '.mu-image-container',
  '.mu-copy-header-link',
  '.mu-fold-toggle',
  '.mu-task-list-checkbox',
  '.mu-language-input',
  '.mu-code-copy',
  'button',
  'input',
  'textarea',
  'select',
  'svg',
  'script',
  'style',
  '[aria-hidden="true"]'
].join(',')

export type TextDirection = 'rtl' | 'ltr'

export const getTextDirection = (text: string): TextDirection | null => {
  if (RTL_TEXT.test(text)) return 'rtl'
  if (LTR_TEXT.test(text)) return 'ltr'
  return null
}

const isContentBlock = (element: Element, root: HTMLElement): boolean => {
  return (
    root.contains(element) &&
    element.closest('.mu-container') !== null &&
    !element.closest(EXCLUDED_BLOCK_SELECTOR) &&
    (!element.hasAttribute('dir') || element.hasAttribute(DIRECTION_ATTRIBUTE))
  )
}

const getDirectionText = (element: HTMLElement): string => {
  let text = ''

  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? ''
      return
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return

    const child = node as HTMLElement
    if (child !== element && child.matches(EXCLUDED_TEXT_SELECTOR)) return

    // A list item's direction follows its own content, not a nested list.
    if (element.tagName === 'LI' && child !== element && child.matches('ul,ol')) return

    node.childNodes.forEach(visit)
  }

  visit(element)
  return text
}

const applyDirection = (element: HTMLElement): void => {
  const direction = getTextDirection(getDirectionText(element))
  const current = element.getAttribute(DIRECTION_ATTRIBUTE)

  if (direction) {
    if (current !== direction) element.setAttribute(DIRECTION_ATTRIBUTE, direction)
  } else if (current !== null) {
    element.removeAttribute(DIRECTION_ATTRIBUTE)
  }
}

/**
 * Applies per-block direction to Muya's rendered Markdown DOM.
 * Only DOM attributes are changed; the document state and Markdown source stay intact.
 */
export const observeRtlContent = (root: HTMLElement): (() => void) => {
  const applyAll = (): void => {
    root.querySelectorAll(BLOCK_SELECTOR).forEach((element) => {
      if (isContentBlock(element, root)) applyDirection(element as HTMLElement)
    })
  }

  const Observer = root.ownerDocument.defaultView?.MutationObserver
  if (!Observer) {
    applyAll()
    return () => {
      root.querySelectorAll('[' + DIRECTION_ATTRIBUTE + ']').forEach((element) => {
        element.removeAttribute(DIRECTION_ATTRIBUTE)
      })
    }
  }

  const observer = new Observer((records) => {
    const changed = new Set<HTMLElement>()

    const enqueue = (node: Node): void => {
      let element: Element | null =
        node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement

      if (!element || !root.contains(element)) return

      // Re-evaluate enclosing list items and quotes when a child paragraph changes.
      while (element) {
        if (element.matches(BLOCK_SELECTOR) && isContentBlock(element, root)) {
          changed.add(element as HTMLElement)
        }
        if (element === root) break
        element = element.parentElement
      }

      if (node.nodeType === Node.ELEMENT_NODE) {
        const addedElement = node as Element
        addedElement.querySelectorAll(BLOCK_SELECTOR).forEach((descendant) => {
          if (isContentBlock(descendant, root)) changed.add(descendant as HTMLElement)
        })
      }
    }

    records.forEach((record) => {
      enqueue(record.target)
      record.addedNodes.forEach(enqueue)
    })

    changed.forEach(applyDirection)
  })

  applyAll()
  observer.observe(root, { childList: true, characterData: true, subtree: true })

  return () => {
    observer.disconnect()
    root.querySelectorAll('[' + DIRECTION_ATTRIBUTE + ']').forEach((element) => {
      element.removeAttribute(DIRECTION_ATTRIBUTE)
    })
  }
}
