export type UiDirection = 'ltr' | 'rtl'

/** Direction of the application shell, driven by the interface language. */
export const getUiDirection = (): UiDirection =>
  document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'

/**
 * Multiplier for pointer deltas along the inline axis. In RTL, moving the
 * pointer toward the left grows a panel docked on the right.
 */
export const getInlineDragSign = (): 1 | -1 => (getUiDirection() === 'rtl' ? -1 : 1)
