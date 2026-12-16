import { watch, type Ref } from 'vue'
import dragula from 'dragula'
import autoScroll from 'dom-autoscroller'
import { useEditorStore } from '@/store/editor'
import '@/assets/styles/tabDrag.css'

interface AutoScroller {
  readonly down: boolean
  destroy(forceCleanAnimation?: boolean): void
}

// CSS pixels; tolerate pointer drift so a click is not swallowed as a drag (#4895).
const DRAG_THRESHOLD_PX = 5
const DEFAULT_DETACH_THRESHOLD_PX = 48
const HOVER_THROTTLE_MS = 50

export interface TabReorderOptions {
  canDetach?: () => boolean
  canMerge?: () => boolean
  onDetach?: (tabId: string) => void
  onDragHover?: (active: boolean) => void
  detachThresholdPx?: number
}

export const useTabReorder = (
  container: Ref<HTMLElement | null>,
  scrollContainer: Ref<HTMLElement | null>,
  direction: 'horizontal' | 'vertical',
  options?: TabReorderOptions
): void => {
  const editorStore = useEditorStore()

  watch([container, scrollContainer], ([list, scroller], _previous, onCleanup) => {
    if (!list || !scroller) return

    let originalNext: ChildNode | null = null
    let draggedTabId: string | null = null
    let detachReady = false
    let canceledByEscapeOrBlur = false
    let hoverActive = false
    let lastHoverSentAt = 0
    const detachThreshold = options?.detachThresholdPx ?? DEFAULT_DETACH_THRESHOLD_PX
    const positions = new Map<HTMLElement, { x: number; y: number }>()
    const animations = new Map<HTMLElement, Animation>()
    const stopAnimations = (): void => {
      for (const animation of animations.values()) animation.cancel()
      animations.clear()
    }
    const rememberPositions = (): void => {
      positions.clear()
      for (const child of list.children) {
        if (child instanceof HTMLElement && !child.classList.contains('gu-mirror')) {
          positions.set(child, { x: child.offsetLeft, y: child.offsetTop })
        }
      }
    }
    const animateReorder = (dragged: Element): void => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      for (const [row, previous] of positions) {
        if (row === dragged) continue
        const dx = previous.x - row.offsetLeft
        const dy = previous.y - row.offsetTop
        if (dx === 0 && dy === 0) continue
        // Include unfinished motion so reversing a drag does not snap neighboring rows.
        const transform = new DOMMatrixReadOnly(getComputedStyle(row).transform)
        animations.get(row)?.cancel()
        animations.set(row, row.animate([
          { transform: `translate(${dx + transform.m41}px, ${dy + transform.m42}px)` },
          { transform: 'translate(0, 0)' }
        ], { duration: 150, easing: 'ease-out' }))
      }
      rememberPositions()
    }
    // Preserve Vue's fragment anchors as well as its element order before reconciliation.
    const restoreDomOrder = (element: Element, source: Element): void => {
      stopAnimations()
      source.insertBefore(element, originalNext?.parentNode === source ? originalNext : null)
    }

    const setMirrorDetachStyle = (ready: boolean): void => {
      const mirror = list.querySelector<HTMLElement>('.gu-mirror') ?? document.querySelector<HTMLElement>('.gu-mirror')
      if (mirror) mirror.classList.toggle('gu-mirror--detach-ready', ready)
    }

    const emitHover = (active: boolean, force = false): void => {
      if (!options?.onDragHover) return
      const now = Date.now()
      if (!active) {
        if (!hoverActive && !force) return
        hoverActive = false
        lastHoverSentAt = now
        options.onDragHover(false)
        return
      }
      if (!hoverActive || force || now - lastHoverSentAt >= HOVER_THROTTLE_MS) {
        hoverActive = true
        lastHoverSentAt = now
        options.onDragHover(true)
      }
    }

    const updateDetachState = (clientX: number, clientY: number): void => {
      const canNewWindow = options?.canDetach ? options.canDetach() : true
      const canMergeWindow = options?.canMerge ? options.canMerge() : false
      if (!options?.onDetach || (!canNewWindow && !canMergeWindow)) {
        detachReady = false
        setMirrorDetachStyle(false)
        emitHover(false)
        return
      }
      const rect = scroller.getBoundingClientRect()
      const outsideViewport =
        clientX < 0 || clientX > window.innerWidth || clientY < 0 || clientY > window.innerHeight
      const outsideStrip =
        direction === 'horizontal'
          ? clientY > rect.bottom + detachThreshold || clientY < rect.top - detachThreshold
          : clientX > rect.right + detachThreshold || clientX < rect.left - detachThreshold
      detachReady = outsideViewport || outsideStrip
      setMirrorDetachStyle(detachReady && canNewWindow)
      emitHover(detachReady)
    }

    const handlePointerMove = (event: MouseEvent): void => {
      if (!drake.dragging) return
      updateDetachState(event.clientX, event.clientY)
    }
    const handlePointerUp = (event: MouseEvent): void => {
      if (!drake.dragging) return
      updateDetachState(event.clientX, event.clientY)
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && drake.dragging) {
        canceledByEscapeOrBlur = true
        detachReady = false
        setMirrorDetachStyle(false)
        emitHover(false, true)
        drake.cancel(true)
      }
    }
    const handleWindowBlur = (): void => {
      if (!drake.dragging) return
      canceledByEscapeOrBlur = true
      detachReady = false
      setMirrorDetachStyle(false)
      emitHover(false, true)
    }

    const detachDragListeners = (): void => {
      window.removeEventListener('mousemove', handlePointerMove, true)
      window.removeEventListener('mouseup', handlePointerUp, true)
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('blur', handleWindowBlur)
      setMirrorDetachStyle(false)
      emitHover(false)
    }

    const drake = dragula([list], {
      direction,
      revertOnSpill: true,
      mirrorContainer: list,
      ignoreInputTextSelection: false,
      slideFactorX: DRAG_THRESHOLD_PX,
      slideFactorY: DRAG_THRESHOLD_PX,
      moves: (element, _source, handle) =>
        !!element?.hasAttribute('data-id') &&
        !element.classList.contains('list-leave-active') &&
        !handle?.closest('button')
    })
      .on('drag', (element) => {
        originalNext = element.nextSibling
        draggedTabId = element.getAttribute('data-id')
        detachReady = false
        canceledByEscapeOrBlur = false
        rememberPositions()
        if (options?.onDetach) {
          window.addEventListener('mousemove', handlePointerMove, true)
          window.addEventListener('mouseup', handlePointerUp, true)
          window.addEventListener('keydown', handleKeyDown, true)
          window.addEventListener('blur', handleWindowBlur)
        }
      })
      .on('shadow', animateReorder)
      .on('cancel', (element, _container, source) => {
        const canNewWindow = options?.canDetach ? options.canDetach() : true
        const canMergeWindow = options?.canMerge ? options.canMerge() : false
        const shouldDetach =
          !canceledByEscapeOrBlur &&
          detachReady &&
          !!draggedTabId &&
          !!options?.onDetach &&
          (canNewWindow || canMergeWindow)
        const tabIdToDetach = draggedTabId
        restoreDomOrder(element, source)
        if (shouldDetach && tabIdToDetach) {
          options?.onDetach?.(tabIdToDetach)
        }
      })
      .on('drop', (element, _target, source, sibling) => {
        const fromId = element.getAttribute('data-id')
        const toId = sibling?.classList.contains('gu-mirror')
          ? null
          : sibling?.getAttribute('data-id') ?? null

        restoreDomOrder(element, source)
        if (fromId) editorStore.EXCHANGE_TABS_BY_ID({ fromId, toId })
      })
      .on('dragend', () => {
        detachDragListeners()
        draggedTabId = null
        detachReady = false
        canceledByEscapeOrBlur = false
        stopAnimations()
        positions.clear()
      })

    const autoScroller: AutoScroller = autoScroll([scroller], {
      margin: 20,
      maxSpeed: 6,
      scrollWhenOutside: false,
      autoScroll: () => autoScroller.down && drake.dragging
    })

    onCleanup(() => {
      detachDragListeners()
      stopAnimations()
      autoScroller.destroy(true)
      drake.cancel(true)
      drake.destroy()
    })
  }, { flush: 'post' })
}
