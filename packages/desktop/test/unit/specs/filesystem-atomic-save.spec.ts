import { describe, expect, it, vi, beforeEach } from 'vitest'

// #6306: kio-fuse (and other virtual filesystems) reject the
// ownership-preservation chown with ENOTTY, which write-file-atomic's
// allowlist does not cover, so the whole save failed.
const writeFileAtomic = vi.fn()

vi.mock('write-file-atomic', () => ({ default: writeFileAtomic }))

const { writeFile } = await import('../../../src/main/filesystem/index')

describe('writeFile atomic save fallback (#6306)', () => {
  beforeEach(() => {
    writeFileAtomic.mockReset()
  })

  it('retries without the ownership chown when chown fails with ENOTTY', async() => {
    const enotty = Object.assign(new Error("ENOTTY: inappropriate ioctl for device, chown '/run/user/1000/kio-fuse/x'"), { code: 'ENOTTY' })
    writeFileAtomic
      .mockRejectedValueOnce(enotty)
      .mockResolvedValueOnce(undefined)

    await writeFile('/tmp/ponytail-6306.md', '# hello', 'utf-8')

    expect(writeFileAtomic).toHaveBeenCalledTimes(2)
    const retryOptions = writeFileAtomic.mock.calls[1][2]
    expect(retryOptions).toMatchObject({ encoding: 'utf-8', chown: false })
  })

  it('keeps retrying the rename race before falling back', async() => {
    const enotty = Object.assign(new Error('ENOTTY: inappropriate ioctl for device, chown x'), { code: 'ENOTTY' })
    const eperm = Object.assign(new Error('EPERM: operation not permitted, rename x'), { code: 'EPERM' })
    writeFileAtomic
      .mockRejectedValueOnce(eperm)
      .mockRejectedValueOnce(enotty)
      .mockResolvedValueOnce(undefined)

    vi.useFakeTimers()
    const save = writeFile('/tmp/ponytail-6306.md', '# hello', 'utf-8')
    await vi.runAllTimersAsync()
    await expect(save).resolves.toBeUndefined()
    vi.useRealTimers()

    expect(writeFileAtomic).toHaveBeenCalledTimes(3)
    expect(writeFileAtomic.mock.calls[2][2]).toMatchObject({ chown: false })
  })

  it('still rethrows errors that are not a chown ENOTTY', async() => {
    const eacces = Object.assign(new Error('EACCES: permission denied, open x'), { code: 'EACCES' })
    writeFileAtomic.mockRejectedValue(eacces)

    await expect(writeFile('/tmp/ponytail-6306.md', '# hello', 'utf-8')).rejects.toMatchObject({ code: 'EACCES' })
    // EACCES is a rename-race code: the existing backoff still applies (1 + 3 retries).
    expect(writeFileAtomic).toHaveBeenCalledTimes(4)
    // The fallback must not have been attempted with chown disabled.
    expect(writeFileAtomic.mock.calls.some(([, , opts]) => (opts as { chown?: boolean })?.chown === false)).toBe(false)
  })
})
