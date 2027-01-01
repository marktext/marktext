// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { onHandlers, menuPopup, appMenuPopup, fromWebContents, getApplicationMenu } = vi.hoisted(
  () => ({
    onHandlers: new Map<string, (...args: unknown[]) => void>(),
    menuPopup: vi.fn(),
    appMenuPopup: vi.fn(),
    fromWebContents: vi.fn(),
    getApplicationMenu: vi.fn()
  })
)

vi.mock('electron', () => {
  class FakeMenu {
    items: unknown[] = []
    append(item: unknown) {
      this.items.push(item)
    }

    popup = menuPopup
    static getApplicationMenu = getApplicationMenu
  }

  class FakeMenuItem {
    options: unknown
    constructor(options: unknown) {
      this.options = options
    }
  }

  return {
    BrowserWindow: { fromWebContents },
    Menu: FakeMenu,
    MenuItem: FakeMenuItem,
    ipcMain: {
      on: (channel: string, handler: (...args: unknown[]) => void) =>
        onHandlers.set(channel, handler),
      handle: vi.fn()
    }
  }
})

vi.mock('electron-log', () => ({ default: { error: vi.fn() } }))

import { registerWindowHandlers, toPopupCoordinates } from 'main_renderer/ipc/window'

const send = (channel: string, event: unknown, ...args: unknown[]) => {
  const handler = onHandlers.get(channel)
  if (!handler) throw new Error(`Missing window IPC handler: ${channel}`)
  handler(event, ...args)
}

const makeEvent = (zoomFactor: number) => ({
  sender: {
    getZoomFactor: vi.fn(() => zoomFactor),
    send: vi.fn()
  }
})

beforeEach(() => {
  vi.resetAllMocks()
  onHandlers.clear()
  fromWebContents.mockReturnValue({ id: 7 })
  getApplicationMenu.mockReturnValue({ popup: appMenuPopup })
  registerWindowHandlers()
})

describe('toPopupCoordinates', () => {
  it('scales CSS pixels by zoom factor and rounds to integers', () => {
    expect(toPopupCoordinates({ x: 300, y: 200 }, 1)).toEqual({ x: 300, y: 200 })
    expect(toPopupCoordinates({ x: 200, y: 133 }, 1.5)).toEqual({ x: 300, y: 200 })
    expect(toPopupCoordinates({ x: 400, y: 266 }, 0.75)).toEqual({ x: 300, y: 200 })
    expect(toPopupCoordinates({ x: 267, y: 180 }, 1.125)).toEqual({ x: 300, y: 203 })
    expect(toPopupCoordinates({ x: 12.4, y: 84.6 }, 1)).toEqual({ x: 12, y: 85 })
  })

  it('normalizes negative zero to positive zero for int32 compatibility', () => {
    const coords = toPopupCoordinates({ x: -0.1, y: -0.2 }, 1)
    expect(Object.is(coords.x, 0)).toBe(true)
    expect(Object.is(coords.y, 0)).toBe(true)
  })

  it('omits missing, non-finite, or out-of-range coordinates so Electron falls back to cursor', () => {
    expect(toPopupCoordinates(undefined, 1.5)).toEqual({})
    expect(toPopupCoordinates({ x: Number.NaN, y: 10 }, 1.5)).toEqual({})
    expect(toPopupCoordinates({ x: 10, y: Number.POSITIVE_INFINITY }, 1.5)).toEqual({})
    expect(toPopupCoordinates({ x: 1e12, y: 10 }, 1)).toEqual({})
  })

  it('falls back to scale 1 when zoom factor is invalid', () => {
    expect(toPopupCoordinates({ x: 120, y: 80 }, 0)).toEqual({ x: 120, y: 80 })
    expect(toPopupCoordinates({ x: 120, y: 80 }, -1)).toEqual({ x: 120, y: 80 })
    expect(toPopupCoordinates({ x: 120, y: 80 }, Number.NaN)).toEqual({ x: 120, y: 80 })
  })
})

describe('window menu popup IPC coordinate scaling', () => {
  it('scales context menu coordinates by the sender webContents zoom factor', () => {
    const event = makeEvent(1.5)
    send('mt::menu::popup', event, [{ id: 'mi-1', label: 'Copy' }], { x: 200, y: 133 })

    expect(event.sender.getZoomFactor).toHaveBeenCalledOnce()
    expect(menuPopup).toHaveBeenCalledWith(
      expect.objectContaining({
        window: { id: 7 },
        x: 300,
        y: 200
      })
    )
  })

  it('rounds fractional coordinates from DOMRect or fractional zoom before calling Menu.popup', () => {
    const event = makeEvent(1.125)
    send('mt::menu::popup', event, [{ id: 'mi-1', label: 'Copy' }], { x: 100.4, y: 200.6 })

    expect(menuPopup).toHaveBeenCalledWith(
      expect.objectContaining({
        x: 113,
        y: 226
      })
    )
  })

  it('leaves x and y undefined when no position is supplied', () => {
    const event = makeEvent(1.5)
    send('mt::menu::popup', event, [{ id: 'mi-1', label: 'Copy' }])

    expect(menuPopup).toHaveBeenCalledWith(
      expect.objectContaining({
        window: { id: 7 },
        x: undefined,
        y: undefined
      })
    )
  })

  it('scales application menu popup coordinates by the sender webContents zoom factor', () => {
    const event = makeEvent(1.5)
    send('mt::menu::popup-application', event, { x: 23, y: 20 })

    expect(event.sender.getZoomFactor).toHaveBeenCalledOnce()
    expect(appMenuPopup).toHaveBeenCalledWith({
      window: { id: 7 },
      x: 35,
      y: 30
    })
  })
})
