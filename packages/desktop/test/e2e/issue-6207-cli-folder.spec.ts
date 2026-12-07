import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { launchElectron } from './helpers'

test('a folder passed on the command line opens with its tree visible', async() => {
  const folder = mkdtempSync(path.join(tmpdir(), 'marktext-cli-folder-'))
  writeFileSync(path.join(folder, 'note.md'), '# note\n')
  const { app, page } = await launchElectron([folder])
  try {
    await expect(page.locator('.tree-wrapper').getByText('note.md', { exact: true })).toBeVisible()
  } finally {
    await app.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
