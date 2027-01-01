import { expect, test } from '../fixtures/muya';
import { loadMarkdown } from '../helpers/keyboard';

test('automatic equation numbers continue across math blocks and rows (#6299)', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'reads generated numbers through the Chromium accessibility tree');
    await loadMarkdown(page, String.raw`$$
\begin{equation}a = b\end{equation}
$$

$$
c = d \tag{A}
$$

$$
\begin{align}e &= f \\ g &= h\end{align}
$$`);
    await expect(page.locator('.mu-math-preview .eqn-num')).toHaveCount(3);

    // KaTeX generates the digits with a CSS counter, so textContent omits them.
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    await cdp.detach();
    const numbers = nodes
        .filter(node => node.role?.value === 'StaticText')
        .map(node => String(node.name?.value ?? ''))
        .filter(text => /^\d+$/.test(text));
    expect(numbers).toEqual(['1', '2', '3']);
});
