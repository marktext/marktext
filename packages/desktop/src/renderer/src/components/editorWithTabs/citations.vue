<template>
  <div
    v-if="files"
    class="citation-controls"
    :title="paths"
  >
    <span
      v-if="failed"
      role="alert"
    >
      {{ t('editor.citations.failed') }}
    </span>
    <button
      type="button"
      :disabled="busy"
      @click="refresh"
    >
      {{ t(enabled ? 'editor.citations.refresh' : 'editor.citations.render') }}
      · {{ files.bibliography.map(file => path.basename(file)).join(', ') }}
    </button>
    <button
      v-if="enabled"
      type="button"
      @click="disable"
    >
      {{ t('editor.citations.hide') }}
    </button>
  </div>
  <Teleport :to="root">
    <aside
      v-if="references"
      class="citation-references"
      contenteditable="false"
    >
      <h2>{{ t('editor.citations.references') }}</h2>
      <div ref="list" />
    </aside>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { citationFiles, enabledCitations, enableCitations, yamlHeader } from '@/citations/files'
import { formatCitations } from '@/citations/render'

const props = defineProps<{
  root: HTMLElement
  doc: { markdown: string; pathname?: string | null }
}>()
const { t } = useI18n()
const path = window.path
const header = computed(() => {
  const text = props.doc.markdown
  return text.startsWith('---') ? yamlHeader.exec(text)?.[0] ?? '' : ''
})
const files = computed(() => citationFiles({ markdown: header.value, pathname: props.doc.pathname }))
const paths = computed(() => [...(files.value?.bibliography ?? []), files.value?.csl].filter(Boolean).join('\n'))
const enabled = ref(!!enabledCitations(props.doc))
const revision = ref(0)
const references = shallowRef<Element | null>(null)
const list = ref<HTMLElement | null>(null)
const busy = ref(false)
const failed = ref(false)

watchPostEffect(() => {
  if (list.value && references.value) list.value.replaceChildren(references.value)
})

function disable() {
  enableCitations(props.doc)
  enabled.value = false
}

function refresh() {
  enableCitations(props.doc, files.value)
  enabled.value = true
  revision.value++
}

watch(() => JSON.stringify(files.value), disable)
watch([enabled, revision, () => props.root], (_, __, cleanup) => {
  if (!enabled.value || !files.value) return
  const sources = files.value
  const root = props.root
  const citations = () => Array.from(root.querySelectorAll<HTMLElement>('.mu-plain-text > .mu-citation'))
  let previous = ''
  let labels: string[] = []
  let timer: ReturnType<typeof setTimeout>
  let disposed = false

  const update = async() => {
    const nodes = citations()
    const clusters = nodes.map(node => node.textContent ?? '')
    const key = JSON.stringify(clusters)
    if (previous !== key) {
      previous = key
      labels = []
      busy.value = true
      const result = await formatCitations(sources, clusters).catch(() => null)
      if (disposed || previous !== key) return
      busy.value = false
      failed.value = !result
      references.value = result?.references ?? null
      labels = (result?.labels ?? []).map(label => label?.textContent ?? '')
    }
    // Muya replaces inline nodes when the cursor enters or leaves syntax.
    // Decorate the new nodes without changing the editable text or offsets.
    citations().forEach((node, index) => {
      if (labels[index] && node.textContent === clusters[index]) node.dataset.citeLabel = labels[index]
      else delete node.dataset.citeLabel
    })
  }

  const observer = new MutationObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(update, 250)
  })
  observer.observe(root, { childList: true, characterData: true, subtree: true })
  void update()
  cleanup(() => {
    disposed = true
    observer.disconnect()
    clearTimeout(timer)
    for (const node of citations()) delete node.dataset.citeLabel
    references.value = null
    failed.value = false
    busy.value = false
  })
}, { immediate: true })
</script>

<style>
.citation-controls {
  position: absolute;
  bottom: 8px;
  right: 18px;
  display: flex;
  max-width: 90%;
  align-items: center;
  background: var(--editorBgColor);
  color: var(--editorColor);
  font-size: 12px;
  z-index: 2;
}
.citation-controls button {
  padding: 4px 8px;
  border: 0;
  background: transparent;
  color: var(--linkColor, var(--themeColor));
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.citation-controls button:hover {
  background: var(--floatHoverColor);
}
.mu-citation[data-cite-label]:not(.mu-active > .mu-content *):not(:has(.mu-highlight, .mu-selection)) {
  display: inline-block;
  max-width: 100%;
  font-size: 0;
}
.mu-citation[data-cite-label]:not(.mu-active > .mu-content *):not(:has(.mu-highlight, .mu-selection))::after {
  content: attr(data-cite-label);
  font-size: var(--mu-font-size, 16px);
}
.editor-component:has(> .citation-references) .mu-container {
  min-height: 0;
  padding-bottom: 0;
}
.citation-references {
  box-sizing: border-box;
  max-width: var(--editor-area-width, 800px);
  margin: 0 auto;
  padding: 1em 50px 100vh 74px;
  overflow-wrap: anywhere;
  user-select: text;
}
.citation-references .csl-entry {
  margin-block: .5em;
}
</style>
