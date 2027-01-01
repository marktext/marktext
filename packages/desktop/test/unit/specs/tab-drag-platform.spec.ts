// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { supportsTabScreenCoordinates, TabDrag } from '../../../src/main/applicationState/tabDrag'

const { commandLine, cursor } = vi.hoisted(() => ({
  commandLine: vi.fn(() => ''),
  cursor: vi.fn()
}))
vi.mock('electron', () => ({
  app: { commandLine: { getSwitchValue: commandLine } },
  screen: { getCursorScreenPoint: cursor },
  BrowserWindow: { getAllWindows: () => [] }
}))
const originalPlatform = process.platform

beforeEach(() => {
  vi.stubEnv('XDG_SESSION_TYPE', undefined)
  vi.stubEnv('WAYLAND_DISPLAY', undefined)
  vi.stubEnv('ELECTRON_OZONE_PLATFORM_HINT', undefined)
  commandLine.mockReturnValue('')
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform })
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it('disables global tab dragging on Linux Wayland without querying global coordinates', () => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  vi.stubEnv('XDG_SESSION_TYPE', 'wayland')
  const transfer = vi.fn()
  const drag = new TabDrag(new Map(), transfer)
  expect(drag.canBegin()).toBe(false)
  expect(cursor).not.toHaveBeenCalled()
  expect(transfer).not.toHaveBeenCalled()
})

it.each(['linux', 'win32', 'darwin'])(
  'allows global tab dragging outside Wayland on %s',
  (platform) => {
    Object.defineProperty(process, 'platform', { value: platform })
    vi.stubEnv('XDG_SESSION_TYPE', 'x11')
    const transfer = vi.fn()
    const drag = new TabDrag(new Map(), transfer)
    expect(drag.canBegin()).toBe(true)
    expect(cursor).not.toHaveBeenCalled()
    expect(transfer).not.toHaveBeenCalled()
  }
)

it.each([
  ['linux', '', { XDG_SESSION_TYPE: 'wayland' }, false],
  ['linux', '', { WAYLAND_DISPLAY: 'wayland-0' }, false],
  ['linux', 'wayland', {}, false],
  ['linux', 'x11', { XDG_SESSION_TYPE: 'wayland' }, true],
  ['linux', '', { XDG_SESSION_TYPE: 'x11' }, true],
  ['win32', '', {}, true],
  ['darwin', '', {}, true]
])(
  'checks coordinates on %s with ozone %s and environment %j',
  (platform, ozone, environment, expected) => {
    expect(supportsTabScreenCoordinates(platform, ozone, environment)).toBe(expected)
  }
)
