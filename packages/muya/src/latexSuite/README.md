# LaTeX Suite for Muya

Typing behaviour of [obsidian-latex-suite](https://github.com/artisticat1/obsidian-latex-suite)
1.14.7 (MIT, (c) 2022 artisticat1, licence in `../../third_party/latex-suite`).
Enabled by the `latexSuite` option (default: off).

- `generated.ts`: upstream snippets, converted by `node scripts/convertLatexSuite.mjs`
- `functions.ts`: hand ports of the five JavaScript snippets
- `snippets.ts`, `context.ts`, `tabstops.ts`, `math.ts`: editor-independent engine
- `controller.ts`: the connection to the editor

Not ported: matrix shortcuts, conceal, math preview, bracket highlighting, user snippets, source mode.
