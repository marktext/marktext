// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CheckpointService } from '../../../src/main/applicationState/checkpointService'
import { DocumentRegistry } from '../../../src/main/applicationState/documentRegistry'
import { ApplicationStateStore, RecoveryStore } from '../../../src/main/applicationState/storage'
import {
  createFileLocation,
  createStateId,
  createWorkspaceDescriptor
} from '../../../src/main/applicationState/identity'
import { contentSha256 } from 'common/filesystem'
import { applicationState, dirtyRecord, windowSnapshot } from '../fixtures/startupState'
import type { DocumentSnapshot, WindowSnapshot } from '../../../src/shared/types/applicationState'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

const createFileDocument = (directory: string, name: string, markdown: string): DocumentSnapshot => {
  const location = createFileLocation(join(directory, name))
  return {
    id: createStateId(),
    title: name,
    resource: { kind: 'file', location, pendingCreation: false },
    content: {
      kind: 'disk',
      baseline: {
        exists: true,
        rawSha256: contentSha256(markdown),
        sizeBytes: Buffer.byteLength(markdown),
        mtimeMs: 100
      }
    },
    readOnly: false,
    saveFormat: {
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      adjustLineEndingOnSave: false,
      trimTrailingNewline: 2
    },
    view: null
  }
}

const createSetup = async() => {
  const directory = await mkdtemp(join(tmpdir(), 'marktext-tab-detach-'))
  directories.push(directory)

  let failStage: 'body' | 'metadata' | null = null
  const metadata = new ApplicationStateStore(directory, {
    beforeReplace: async() => {
      if (failStage === 'metadata') throw new Error('metadata unavailable')
    }
  })
  const recovery = new RecoveryStore(directory, {
    beforeReplace: async() => {
      if (failStage === 'body') throw new Error('body unavailable')
    }
  })

  const winA = windowSnapshot()
  const docA1 = createFileDocument(directory, 'alpha.md', '# Alpha\n')
  const docA2: DocumentSnapshot = {
    ...dirtyRecord(winA.id).document,
    id: createStateId(),
    title: 'Untitled-2',
    content: { kind: 'recovery', contentRevision: 1 }
  }
  winA.documents = [docA1, docA2]
  winA.activeDocumentId = docA2.id

  const state = applicationState([winA])
  await metadata.write(state)
  const service = new CheckpointService(state, metadata, recovery, () => 42)
  const contextA = await service.attachWindow(winA, [
    { documentId: docA1.id, markdown: '# Alpha\n' },
    { documentId: docA2.id, markdown: 'Unsaved draft body', contentRevision: 1 }
  ])
  await service.flush(winA.id, contextA.contextToken)

  return {
    directory,
    metadata,
    recovery,
    service,
    winA,
    docA1,
    docA2,
    fail: (stage: typeof failStage) => {
      failStage = stage
    }
  }
}

describe('DocumentRegistry ownership transfer', () => {
  it('updates ownerWindowId, bumps generation, and restores cleanly on rollback', () => {
    const registry = new DocumentRegistry()
    const winA = createStateId()
    const winB = createStateId()
    const doc = dirtyRecord(winA).document
    registry.register(winA, doc, 'Draft text', { contentRevision: 1 })

    expect(registry.ownedDocuments(winA).map((d) => d.id)).toEqual([doc.id])
    expect(registry.ownedDocuments(winB)).toEqual([])

    const prev = registry.transferOwner(doc.id, winB)
    expect(prev.previousOwnerWindowId).toBe(winA)
    expect(registry.ownedDocuments(winA)).toEqual([])
    expect(registry.ownedDocuments(winB).map((d) => d.id)).toEqual([doc.id])
    expect(registry.pendingRecords(100)).toMatchObject([
      { status: 'dirty', ownerWindowId: winB, documentId: doc.id, markdown: 'Draft text' }
    ])

    registry.restoreOwner(doc.id, prev.previousOwnerWindowId, prev.previousPending)
    expect(registry.ownedDocuments(winA).map((d) => d.id)).toEqual([doc.id])
    expect(registry.ownedDocuments(winB)).toEqual([])
  })

  it('rejects transferring to the same or invalid owner', () => {
    const registry = new DocumentRegistry()
    const winA = createStateId()
    const doc = dirtyRecord(winA).document
    registry.register(winA, doc, 'Draft', { contentRevision: 1 })

    expect(() => registry.transferOwner(doc.id, winA)).toThrow('Invalid target document owner')
    expect(() => registry.transferOwner(doc.id, 'not-a-uuid')).toThrow('Invalid target document owner')
  })
})

describe('CheckpointService tab detach & cross-window transfer', () => {
  it('detaches an unsaved document into a new window and moves its recovery record', async() => {
    const f = await createSetup()
    const targetTemplate: WindowSnapshot = {
      ...windowSnapshot(),
      documents: [],
      activeDocumentId: null
    }

    const result = await f.service.detachDocumentToNewWindow(
      f.winA.id,
      f.docA2.id,
      targetTemplate
    )
    expect(result.status).toBe('persisted')
    if (result.status !== 'persisted') return

    expect(result.snapshot.id).toBe(targetTemplate.id)
    expect(result.snapshot.documents.map((d) => d.id)).toEqual([f.docA2.id])
    expect(result.markdown).toBe('Unsaved draft body')
    expect(result.contentRevision).toBe(1)

    const sourceAfter = f.service.getWindow(f.winA.id)
    expect(sourceAfter?.documents.map((d) => d.id)).toEqual([f.docA1.id])
    expect(sourceAfter?.activeDocumentId).toBe(f.docA1.id)

    expect(await new RecoveryStore(f.directory).readWindow(f.winA.id)).toEqual([])
    expect(await new RecoveryStore(f.directory).readWindow(targetTemplate.id)).toMatchObject([
      {
        status: 'dirty',
        ownerWindowId: targetTemplate.id,
        documentId: f.docA2.id,
        markdown: 'Unsaved draft body'
      }
    ])

    // Detaching the final remaining tab from source window is refused.
    const refused = await f.service.detachDocumentToNewWindow(
      f.winA.id,
      f.docA1.id,
      { ...windowSnapshot(), documents: [], activeDocumentId: null }
    )
    expect(refused).toEqual({ status: 'failed', reason: 'invalid-data' })
  })

  it('rolls back ownership when persistence fails during detach', async() => {
    const f = await createSetup()
    f.fail('metadata')

    const result = await f.service.detachDocumentToNewWindow(f.winA.id, f.docA2.id, {
      ...windowSnapshot(),
      documents: [],
      activeDocumentId: null
    })
    expect(result).toEqual({ status: 'failed', reason: 'storage-unavailable' })

    const sourceAfter = f.service.getWindow(f.winA.id)
    expect(sourceAfter?.documents.map((d) => d.id)).toEqual([f.docA1.id, f.docA2.id])
    expect(f.service.getState().session.windows).toHaveLength(1)

    // Subsequent detach succeeds once storage recovers.
    f.fail(null)
    const retry = await f.service.detachDocumentToNewWindow(f.winA.id, f.docA2.id, {
      ...windowSnapshot(),
      documents: [],
      activeDocumentId: null
    })
    expect(retry.status).toBe('persisted')
  })

  it('transfers an unsaved document into another existing open window', async() => {
    const f = await createSetup()
    const winB = windowSnapshot()
    const docB1 = createFileDocument(f.directory, 'beta.md', '# Beta\n')
    winB.documents = [docB1]
    winB.activeDocumentId = docB1.id
    const ctxB = await f.service.attachWindow(winB, [{ documentId: docB1.id, markdown: '# Beta\n' }])
    await f.service.flush(winB.id, ctxB.contextToken)

    const transferred = await f.service.transferDocumentToWindow(f.winA.id, f.docA2.id, winB.id)
    expect(transferred.status).toBe('persisted')
    if (transferred.status !== 'persisted') return

    expect(transferred.markdown).toBe('Unsaved draft body')
    expect(transferred.sourceWindowClosed).toBe(false)
    expect(f.service.getWindow(f.winA.id)?.documents.map((d) => d.id)).toEqual([f.docA1.id])
    expect(f.service.getWindow(winB.id)?.documents.map((d) => d.id)).toEqual([docB1.id, f.docA2.id])
    expect(f.service.getWindow(winB.id)?.activeDocumentId).toBe(f.docA2.id)

    expect(await new RecoveryStore(f.directory).readWindow(f.winA.id)).toEqual([])
    expect(await new RecoveryStore(f.directory).readWindow(winB.id)).toMatchObject([
      {
        status: 'dirty',
        ownerWindowId: winB.id,
        documentId: f.docA2.id,
        markdown: 'Unsaved draft body'
      }
    ])
  })

  it('re-merges the sole tab of a detached window into another window and closes the empty window', async() => {
    const f = await createSetup()
    const detachedTemplate: WindowSnapshot = {
      ...windowSnapshot(),
      workspace: null,
      documents: [],
      activeDocumentId: null
    }
    const detached = await f.service.detachDocumentToNewWindow(
      f.winA.id,
      f.docA2.id,
      detachedTemplate
    )
    expect(detached.status).toBe('persisted')
    if (detached.status !== 'persisted') return
    expect(f.service.getState().session.windows).toHaveLength(2)

    const remerged = await f.service.transferDocumentToWindow(
      detached.snapshot.id,
      f.docA2.id,
      f.winA.id
    )
    expect(remerged.status).toBe('persisted')
    if (remerged.status !== 'persisted') return

    expect(remerged.sourceWindowClosed).toBe(true)
    expect(remerged.markdown).toBe('Unsaved draft body')
    expect(f.service.getState().session.windows).toHaveLength(1)
    expect(f.service.getWindow(detached.snapshot.id)).toBeNull()
    expect(f.service.getWindow(f.winA.id)?.documents.map((d) => d.id)).toEqual([
      f.docA1.id,
      f.docA2.id
    ])
    expect(f.service.getWindow(f.winA.id)?.activeDocumentId).toBe(f.docA2.id)
    expect(await new RecoveryStore(f.directory).readWindow(detached.snapshot.id)).toEqual([])
    expect(await new RecoveryStore(f.directory).readWindow(f.winA.id)).toMatchObject([
      {
        status: 'dirty',
        ownerWindowId: f.winA.id,
        documentId: f.docA2.id,
        markdown: 'Unsaved draft body'
      }
    ])
  })

  it('keeps a workspace window open when its last tab is transferred to another window', async() => {
    const f = await createSetup()
    const winB = windowSnapshot()
    winB.workspace = createWorkspaceDescriptor([f.directory])
    const docB1 = createFileDocument(f.directory, 'workspace-file.md', '# Workspace\n')
    winB.documents = [docB1]
    winB.activeDocumentId = docB1.id
    const ctxB = await f.service.attachWindow(winB, [
      { documentId: docB1.id, markdown: '# Workspace\n' }
    ])
    await f.service.flush(winB.id, ctxB.contextToken)

    const moved = await f.service.transferDocumentToWindow(winB.id, docB1.id, f.winA.id)
    expect(moved.status).toBe('persisted')
    if (moved.status !== 'persisted') return

    expect(moved.sourceWindowClosed).toBe(false)
    expect(f.service.getWindow(winB.id)?.documents).toEqual([])
    expect(f.service.getWindow(f.winA.id)?.documents.map((d) => d.id)).toContain(docB1.id)
  })
})
