export interface Command {
  name: string
  template: string
  sample: string
}

const entries: Command[] = []

// Each @ is a zero-width tab stop. It never becomes part of the note.
function add(name: string, args = '', sample = '', expansion = '') {
  entries.push({
    name,
    template: expansion || '\\' + name + args,
    sample: sample || '\\' + name
  })
}

add('frac', '{@}{@}', '\\frac{a}{b}')
add('sqrt', '{@}', '\\sqrt{x}')
add('sum', '_{@}^{@}', '\\sum_{i=1}^n')
add('int', '_{@}^{@}', '\\int_a^b')
add('alpha')
add('beta')
add('theta')
add('infty')
add('partial')
add('nabla')
add('lim', '_{@}', '\\lim_{x\\to 0}')
add('prod', '_{@}^{@}', '\\prod_{i=1}^n')
add('dfrac', '{@}{@}', '\\dfrac{a}{b}')
add('tfrac', '{@}{@}', '\\tfrac{a}{b}')
add('binom', '{@}{@}', '\\binom{n}{k}')
add('root', '', '\\sqrt[n]{x}', '\\sqrt[@]{@}')
add('text', '{@}', '\\text{abc}')
add('operatorname', '{@}', '\\operatorname{Var}')
add('overset', '{@}{@}', '\\overset{a}{=}')
add('underset', '{@}{@}', '\\underset{a}{=}')
add('overbrace', '{@}^{@}', '\\overbrace{a+b}^n')
add('underbrace', '{@}_{@}', '\\underbrace{a+b}_n')
add('left', '', '\\left(x\\right)', '\\left(@\\right)')
add('right', ')', ')')
add('abs', '', '\\lvert x\\rvert', '\\left|@\\right|')
add('norm', '', '\\lVert x\\rVert', '\\left\\lVert @\\right\\rVert')
add('ceil', '', '\\lceil x\\rceil', '\\left\\lceil @\\right\\rceil')
add('floor', '', '\\lfloor x\\rfloor', '\\left\\lfloor @\\right\\rfloor')
add('pmod', '{@}', '\\pmod n')
add('stackrel', '{@}{@}', '\\stackrel{?}{=}')
add('xrightarrow', '{@}', '\\xrightarrow{f}')
add('xleftarrow', '{@}', '\\xleftarrow{f}')

function group(names: string) {
  for (const name of names.split(' ')) add(name)
}

group('gamma delta epsilon varepsilon zeta eta vartheta iota kappa varkappa lambda mu nu xi omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega')
group('Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega')
group('iint iiint oint oiint oiiint')
group('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp arg min max sup inf limsup liminf det dim ker gcd Pr deg hom')
group('prime aleph hbar ell imath jmath Re Im top bot')
group('times cdot div pm mp ast star circ bullet diamond oplus ominus otimes odot oslash bigoplus bigotimes coprod bigodot')
group('le leq ge geq lt gt ne neq equiv approx sim simeq cong propto ll gg prec succ preceq succeq asymp parallel perp mid models vdash dashv')
group('in notin ni subset subseteq nsubseteq supset supseteq nsupseteq cap cup bigcap bigcup setminus emptyset varnothing uplus sqcup sqcap')
group('forall exists nexists neg land lor wedge vee bigwedge bigvee implies impliedby iff therefore because')
group('to mapsto gets rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow longrightarrow longleftarrow longleftrightarrow Longrightarrow Longleftarrow Longleftrightarrow uparrow downarrow updownarrow nearrow searrow hookrightarrow')
group('langle rangle lbrace rbrace lvert rvert lVert rVert vert Vert lceil rceil lfloor rfloor')
group('dots cdots ldots vdots ddots')
group('angle triangle square Box degree triangleq checkmark')
group('quad qquad enspace thinspace')
for (const [name, example] of [
  ['mathbb', 'R'], ['mathbf', 'x'], ['mathrm', 'd'],
  ['mathcal', 'L'], ['mathfrak', 'g'], ['mathsf', 'A'],
  ['mathit', 'x'], ['boldsymbol', '\\theta'], ['bm', '\\alpha'],
  ['vec', 'v'], ['hat', 'y'], ['widehat', 'AB'],
  ['bar', 'x'], ['overline', 'AB'], ['underline', 'x'],
  ['overrightarrow', 'AB'], ['overleftarrow', 'AB'],
  ['dot', 'x'], ['ddot', 'x'], ['tilde', 'x'],
  ['widetilde', 'AB'], ['boxed', 'x'], ['cancel', 'x'],
  ['breve', 'x'], ['check', 'x'], ['substack', 'i=1']
]) add(name, '{@}', '\\' + name + '{' + example + '}')

for (const env of ['bmatrix', 'pmatrix', 'matrix', 'vmatrix', 'cases', 'aligned']) {
  const open = '\\begin{' + env + '}'
  const close = '\\end{' + env + '}'
  const inner = env === 'aligned' ? '@&=@\\\\@&=@' : '@ & @ \\\\ @ & @'
  const example = env === 'aligned' ? 'a&=b' : 'a&b\\\\c&d'
  const command = open + inner + close
  add(env, '', open + example + close, command)
  add('begin{' + env + '}', '', open + example + close, command)
}

export const commands: readonly Command[] = entries

export function suggest(prefix: string): Command[] {
  const lower = prefix.toLowerCase()
  const exact: Command[] = []
  const sameCase: Command[] = []
  const others: Command[] = []
  for (const item of commands) {
    if (item.name === prefix) exact.push(item)
    else if (item.name.startsWith(prefix)) sameCase.push(item)
    else if (item.name.toLowerCase().startsWith(lower)) others.push(item)
  }
  return [...exact, ...sameCase, ...others]
}
