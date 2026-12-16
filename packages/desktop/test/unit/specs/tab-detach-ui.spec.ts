import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'

const { popupContextMenu, editorStoreMock } = vi.hoisted(() => ({
  popupContextMenu: vi.fn(),
  editorStoreMock: {
    tabs: [] as Array<{ id: string; pathname: string; filename: string }>,
    EXCHANGE_TABS_BY_ID: vi.fn(),
    DETACH_TAB_TO_NEW_WINDOW: vi.fn(),
    CLOSE_TAB: vi.fn(),
    CLOSE_OTHER_TABS: vi.fn(),
    CLOSE_SAVED_TABS: vi.fn(),
    CLOSE_ALL_TABS: vi.fn(),
    RENAME_FILE: vi.fn(),
    SET_READ_ONLY: vi.fn()
  }
}))

vi.mock('@/store/editor', () => ({
  useEditorStore: () => editorStoreMock
}))

vi.mock('@/contextMenu/popupMenu', () => ({
  popupContextMenu
}))

vi.mock('@/i18n', () => ({
  t: (key: string) => key
}))

import { showContextMenu } from '@/contextMenu/tabs'
import { useTabReorder, type TabReorderOptions } from '@/components/useTabReorder'

const mockRect = (el: HTMLElement, rect: Partial<DOMRect>): void => {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      x: rect.left ?? 0,
      y: rect.top ?? 0,
      left: rect.left ?? 0,
      top: rect.top ?? 0,
      right: rect.right ?? 400,
      bottom: rect.bottom ?? 28,
      width: (rect.right ?? 400) - (rect.left ?? 0),
      height: (rect.bottom ?? 28) - (rect.top ?? 0),
      toJSON: () => ({})
    })
  })
}

const mountTabStrip = async(options: TabReorderOptions) => {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const Host = defineComponent({
    setup() {
      const scroller = ref<HTMLElement | null>(null)
      const list = ref<HTMLElement | null>(null)
      useTabReorder(list, scroller, 'horizontal', options)
      return () =>
        h('div', { ref: scroller, class: 'scrollable-tabs' }, [
          h('ul', { ref: list, class: 'tabs-container' }, [
            h('li', { 'data-id': 'tab-1' }, 'Tab 1'),
            h('li', { 'data-id': 'tab-2' }, 'Tab 2')
          ])
        ])
    }
  })
  const app = createApp(Host)
  app.mount(root)
  await nextTick()
  const scroller = root.querySelector('.scrollable-tabs') as HTMLElement
  mockRect(scroller, { left: 0, top: 0, right: 400, bottom: 28 })
  return {
    root,
    unmount: () => {
      app.unmount()
      root.remove()
    }
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  editorStoreMock.tabs = [
    { id: 'tab-1', pathname: '/a.md', filename: 'a.md' },
    { id: 'tab-2', pathname: '/b.md', filename: 'b.md' }
  ]
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: true })
  })
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => document.body
  })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Tab context menu Move to new window', () => {
  it('enables Move to new window when multiple tabs are open and invokes detach action', () => {
    showContextMenu({ clientX: 10, clientY: 10 }, { id: 'tab-2', pathname: '/b.md' })
    expect(popupContextMenu).toHaveBeenCalledTimes(1)
    const items = popupContextMenu.mock.calls[0][0] as Array<{
      id?: string
      enabled?: boolean
      click?: () => void
    }>
    const moveItem = items.find((item) => item.id === 'moveToNewWindow')
    expect(moveItem).toBeDefined()
    expect(moveItem?.enabled).toBe(true)

    moveItem?.click?.()
    expect(editorStoreMock.DETACH_TAB_TO_NEW_WINDOW).toHaveBeenCalledWith('tab-2')
  })

  it('disables Move to new window when only one tab is open', () => {
    editorStoreMock.tabs = [{ id: 'tab-1', pathname: '/a.md', filename: 'a.md' }]
    showContextMenu({ clientX: 10, clientY: 10 }, { id: 'tab-1', pathname: '/a.md' })
    const items = popupContextMenu.mock.calls[0][0] as Array<{
      id?: string
      enabled?: boolean
    }>
    const moveItem = items.find((item) => item.id === 'moveToNewWindow')
    expect(moveItem).toBeDefined()
    expect(moveItem?.enabled).toBe(false)
  })
})

describe('useTabReorder drag-to-detach', () => {
  it('calls onDetach and toggles detach-ready class when dragged past vertical threshold', async() => {
    const onDetach = vi.fn()
    const onDragHover = vi.fn()
    const wrapper = await mountTabStrip({
      canDetach: () => true,
      onDetach,
      onDragHover,
      detachThresholdPx: 48
    })

    const secondTab = wrapper.root.querySelector('li[data-id="tab-2"]') as HTMLElement
    mockRect(secondTab, { left: 100, top: 0, right: 200, bottom: 28 })

    secondTab.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1, which: 1, clientX: 150, clientY: 14 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 150, clientY: 30 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 150, clientY: 120 })
    )

    const mirror = document.querySelector('.gu-mirror')
    expect(mirror?.classList.contains('gu-mirror--detach-ready')).toBe(true)
    expect(onDragHover).toHaveBeenCalledWith(true)

    document.documentElement.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 150, clientY: 120 })
    )

    expect(onDetach).toHaveBeenCalledExactlyOnceWith('tab-2')
    expect(onDragHover).toHaveBeenLastCalledWith(false)
    wrapper.unmount()
  })

  it('does not detach when Escape is pressed during drag', async() => {
    const onDetach = vi.fn()
    const wrapper = await mountTabStrip({
      canDetach: () => true,
      onDetach,
      detachThresholdPx: 48
    })

    const secondTab = wrapper.root.querySelector('li[data-id="tab-2"]') as HTMLElement
    mockRect(secondTab, { left: 100, top: 0, right: 200, bottom: 28 })

    secondTab.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1, which: 1, clientX: 150, clientY: 14 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 150, clientY: 30 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 150, clientY: 120 })
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    document.documentElement.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 150, clientY: 120 })
    )

    expect(onDetach).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not detach when canDetach returns false (single tab)', async() => {
    const onDetach = vi.fn()
    const wrapper = await mountTabStrip({
      canDetach: () => false,
      onDetach,
      detachThresholdPx: 48
    })

    const firstTab = wrapper.root.querySelector('li[data-id="tab-1"]') as HTMLElement
    mockRect(firstTab, { left: 0, top: 0, right: 100, bottom: 28 })

    firstTab.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1, which: 1, clientX: 50, clientY: 14 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 50, clientY: 30 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 50, clientY: 140 })
    )
    const mirror = document.querySelector('.gu-mirror')
    expect(mirror?.classList.contains('gu-mirror--detach-ready')).toBe(false)

    document.documentElement.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 50, clientY: 140 })
    )
    expect(onDetach).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('allows dragging a single tab for cross-window merge when canMerge is true', async() => {
    const onDetach = vi.fn()
    const onDragHover = vi.fn()
    const wrapper = await mountTabStrip({
      canDetach: () => false,
      canMerge: () => true,
      onDetach,
      onDragHover,
      detachThresholdPx: 48
    })

    const firstTab = wrapper.root.querySelector('li[data-id="tab-1"]') as HTMLElement
    mockRect(firstTab, { left: 0, top: 0, right: 100, bottom: 28 })

    firstTab.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1, which: 1, clientX: 50, clientY: 14 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 50, clientY: 30 })
    )
    document.documentElement.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: -120, clientY: 14 })
    )

    const mirror = document.querySelector('.gu-mirror')
    expect(mirror?.classList.contains('gu-mirror--detach-ready')).toBe(false)
    expect(onDragHover).toHaveBeenCalledWith(true)

    document.documentElement.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: -120, clientY: 14 })
    )

    expect(onDetach).toHaveBeenCalledExactlyOnceWith('tab-1')
    expect(onDragHover).toHaveBeenLastCalledWith(false)
    wrapper.unmount()
  })
})
