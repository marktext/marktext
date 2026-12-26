import { describe, expect, it, afterEach } from 'vitest'
import { getUiDirection, getInlineDragSign } from '@/util/direction'

afterEach(() => {
  document.documentElement.dir = ''
})

describe('renderer util/direction', () => {
  it('reads the UI direction from the document root', () => {
    expect(getUiDirection()).toBe('ltr')
    document.documentElement.dir = 'rtl'
    expect(getUiDirection()).toBe('rtl')
    document.documentElement.dir = 'ltr'
    expect(getUiDirection()).toBe('ltr')
  })

  it('returns a pointer drag sign that matches the sidebar side in RTL', () => {
    expect(getInlineDragSign()).toBe(1)
    document.documentElement.dir = 'rtl'
    expect(getInlineDragSign()).toBe(-1)
  })

  it('treats an unknown root dir as LTR', () => {
    document.documentElement.dir = 'auto'
    expect(getUiDirection()).toBe('ltr')
  })
})
