import { expect, it } from 'vitest'
import CodeMirror from 'codemirror'
import 'codemirror/addon/runmode/runmode'
import overlayMode from '@/codeMirror/overlayMode'
import multiplexMode from '@/codeMirror/mltiplexMode'
import registerMarkdownMathMode from '@/codeMirror/markdownMathMode'

it('marks citation keys in source mode without changing code, math or links', () => {
  overlayMode(CodeMirror)
  multiplexMode(CodeMirror)
  registerMarkdownMathMode(CodeMirror)
  const value = 'Text [@key] and @doe.\n`@code` $@math$ [@link](url)\n~~~js\n@code\n~~~'
  let highlighted = ''
  let source = ''
  CodeMirror.runMode(value, 'markdown-math', (text, style) => {
    source += text
    if (style?.split(' ').includes('citation')) highlighted += text
  })
  expect(highlighted).toBe('[@key]@doe')
  expect(source).toBe(value)
})
