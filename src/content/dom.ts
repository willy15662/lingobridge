import { extractCodeComments } from '../core/code-comments';

/** DOM extraction deliberately excludes controls and generated translations. */
export const OWN_ATTRIBUTE = 'data-local-translate';
const LABEL_SELECTOR = 'a[href],[role="menuitem"],[role="tab"]';
const PROSE_SELECTOR = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,td,th,dt,dd';
export const BLOCK_SELECTOR = `p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,td,th,dt,dd,summary,div,section,article,${LABEL_SELECTOR}`;
export const CODE_COMMENT_SELECTOR = '.pl-c, .hljs-comment, .token.comment, .cm-comment';
export const DIAGRAM_LABEL_SELECTOR = 'svg foreignObject .nodeLabel, svg foreignObject .edgeLabel, svg foreignObject .cluster-label, svg text.messageText, svg text.actor, svg text.labelText, svg text.loopText, svg text.noteText, svg .nodeLabel, svg .edgeLabel';
const INLINE_CODE_STYLE = 'padding: 0.1em 0.35em; border-radius: 4px; background: rgba(127, 127, 127, 0.16); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 0.9em;';
const ATTACH_CLOSING = /^[.,;:!?)\]}'"’”%…、。，；：！？）】」』]/;
const ATTACH_OPENING = /[(\[{'"‘“（【「『]$/;

export function standaloneLabel(element: Element): boolean {
    return element.matches(LABEL_SELECTOR) && !element.closest(PROSE_SELECTOR);
}
// Responsive tab bars measure their children to decide what fits. Adding text
// changes that measurement and can make the site alternate visibility forever.
const AD_SELECTOR = 'ins.adsbygoogle,[id^="google_ads_"],[id^="div-gpt-ad"],[data-ad],[data-ad-client],[data-ad-slot],[data-ad-unit],[data-testid*="ad" i],[aria-label="Advertisement" i],[aria-label="Sponsored" i],[aria-label*="廣告"],.ad-showing,.ytp-ad-module,.ytp-ad-overlay-container,.ytp-ad-player-overlay,ytd-ad-slot-renderer,ytd-in-feed-ad-layout-renderer,ytd-promoted-sparkles-web-renderer,ytd-promoted-video-renderer,ytd-display-ad-renderer,ytd-statement-banner-renderer,ytd-banner-promo-renderer';
const NON_CODE_EXCLUDED = `overflow-nav,.UnderlineNav,nav[aria-label="Repository" i],[role="tablist"],[role="tree"],[role="treeitem"],nav[aria-label*="breadcrumb" i],.react-code-view-header-path,.react-directory-filename-column,script,style,noscript,template,textarea,input,select,option,button,svg,canvas,math,rp,rt,.katex,.MathJax,.MathJax_Display,.MathJax_SVG,.MathJax_CHTML,.math-inline,.math-block,[hidden],[inert],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),[translate="no"],.notranslate,[data-local-translate],.ytp-caption-window-container,${AD_SELECTOR}`;
const EXCLUDED = `pre,[role="code"],${NON_CODE_EXCLUDED}`;

export function isAd(element: Element): boolean { return element.closest(AD_SELECTOR) !== null; }
export interface SourceText {
    node: Text;
    original: string;
    written: string | null;
    inlineCode?: boolean;
}
export function isExcluded(element: Element): boolean { return element.closest(EXCLUDED) !== null; }
export function sourceNodes(element: HTMLElement): SourceText[] {
    const nodes: SourceText[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, { acceptNode(node) { const parent = node.parentElement; return parent && !isExcluded(parent) && node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; } });
    for (let node = walker.nextNode(); node; node = walker.nextNode())
        if (node instanceof Text)
            nodes.push({ node, original: node.data, written: null, inlineCode: node.parentElement?.closest('code,kbd,samp') !== null });
    return nodes;
}
export function rawTextNodes(element: Element): SourceText[] {
    const nodes: SourceText[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            const parent = node.parentElement;
            if (!parent || parent.closest('script,style,noscript,template,[data-local-translate]'))
                return NodeFilter.FILTER_REJECT;
            return node instanceof Text && node.data.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode())
        if (node instanceof Text)
            nodes.push({ node, original: node.data, written: null });
    return nodes;
}
function formatInlineCode(raw: string): string {
    const collapsed = raw.replace(/\s+/g, ' ').trim();
    if (!collapsed)
        return '';
    if (collapsed.startsWith('`') && collapsed.endsWith('`') && collapsed.length >= 2)
        return collapsed;
    return `\`${collapsed}\``;
}
export function normalizedText(nodes: SourceText[], preserveInlineCode = true): string {
    const pieces: string[] = [];
    for (let index = 0; index < nodes.length; index++) {
        const current = nodes[index];
        if (!current)
            continue;
        if (preserveInlineCode && current.inlineCode) {
            const owner = current.node.parentElement?.closest?.('code,kbd,samp') ?? null;
            let combined = current.original;
            while (owner && index + 1 < nodes.length) {
                const next = nodes[index + 1];
                if (!next?.inlineCode)
                    break;
                const nextOwner = next.node.parentElement?.closest?.('code,kbd,samp') ?? null;
                if (nextOwner !== owner)
                    break;
                combined += next.original;
                index++;
            }
            const rawCode = owner && !owner.querySelector(EXCLUDED) ? (owner.textContent ?? combined) : combined;
            const formatted = formatInlineCode(rawCode);
            if (formatted)
                pieces.push(formatted);
            continue;
        }
        pieces.push(current.original);
    }

    let joined = '';
    for (const piece of pieces) {
        if (!piece)
            continue;
        if (!joined) {
            joined = piece;
            continue;
        }
        if (/\s$/.test(joined) || /^\s/.test(piece) || ATTACH_CLOSING.test(piece) || ATTACH_OPENING.test(joined))
            joined += piece;
        else
            joined += ' ' + piece;
    }
    return joined.replace(/\s+/g, ' ').trim();
}
export function renderTranslationContent(container: HTMLElement, text: string, renderInlineCode: boolean): void {
    container.replaceChildren();
    if (!renderInlineCode) {
        container.textContent = text;
        return;
    }
    const pattern = /`([^`\n]+)`/g;
    let last = 0;
    for (const match of text.matchAll(pattern)) {
        const index = match.index ?? 0;
        if (index > last)
            container.append(document.createTextNode(text.slice(last, index)));
        const code = document.createElement('code');
        code.textContent = match[1] ?? '';
        code.style.cssText = INLINE_CODE_STYLE;
        container.append(code);
        last = index + match[0].length;
    }
    if (last < text.length)
        container.append(document.createTextNode(text.slice(last)));
}
export function compactTranslation(element: HTMLElement, text: string): boolean {
    return text.length <= 80 && (standaloneLabel(element) || element.matches('h1,h2,h3,h4,h5,h6,th,dt,summary') ||
        element.closest('nav,header,aside,[role="navigation"],[role="tablist"],td,th') !== null ||
        ['flex', 'inline-flex', 'grid', 'inline-grid'].includes(getComputedStyle(element).display));
}
export function candidate(element: HTMLElement): boolean {
    if (isExcluded(element) || element.hidden || element.getAttribute('aria-hidden') === 'true')
        return false;
    // GitHub file browser rows remain excluded while prose links stay intact.
    if (element.matches('a[href*="/blob/"],a[href*="/tree/"]') && standaloneLabel(element))
        return false;
    // A standalone UI link owns its nested icon/label wrappers. Prose links
    // remain part of their paragraph so sentence extraction stays intact.
    if (element.matches(LABEL_SELECTOR) && !standaloneLabel(element)) return false;
    const labelOwner = element.parentElement?.closest(LABEL_SELECTOR);
    if (labelOwner && standaloneLabel(labelOwner)) return false;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden')
        return false;
    // A leaf block owns the entire sentence, including inline links and emphasis.
    if (!standaloneLabel(element) && Array.from(element.querySelectorAll(BLOCK_SELECTOR)).some(child => !isExcluded(child) && (!child.matches(LABEL_SELECTOR) || standaloneLabel(child))))
        return false;
    const text = normalizedText(sourceNodes(element));
    const plain = text.replace(/^`+|`+$/g, '');
    // Preserve identifiers, filenames, project IDs, hashes, and numeric metadata.
    if (/^[\w.@/-]+$/.test(plain) && (/[._/@-]/.test(plain) || !/[a-zA-Z]{2}/.test(plain)))
        return false;
    return plain.length >= 2 && /[\p{L}\p{N}]/u.test(plain);
}
export function collectBlocks(root: ParentNode): HTMLElement[] {
    const elements: HTMLElement[] = [];
    if (root instanceof HTMLElement && root.matches(BLOCK_SELECTOR) && candidate(root))
        elements.push(root);
    for (const node of root.querySelectorAll(BLOCK_SELECTOR))
        if (node instanceof HTMLElement && candidate(node))
            elements.push(node);
    return elements;
}
function isCodeAreaHidden(element: HTMLElement): boolean {
    if (element.closest(NON_CODE_EXCLUDED) !== null || element.hidden || element.getAttribute('aria-hidden') === 'true')
        return true;
    const style = getComputedStyle(element);
    return style.display === 'none' || style.visibility === 'hidden';
}
function hasCommentFragmentText(text: string): boolean {
    if (/^\s*#(?:!|[ \t]*(?:include|define|undef|ifdef|ifndef|if|elif|else|endif|pragma|error|warning|line|region|endregion)\b)/.test(text))
        return false;
    const stripped = text.replace(/^[ \t]*(?:\*[ \t]?|\/\/\/?[ \t]?|#+[ \t]?|--+[ \t]?)/, '').trim();
    return /\p{L}{2,}/u.test(stripped);
}
export function collectCodeCommentElements(root: ParentNode): HTMLElement[] {
    const elements: HTMLElement[] = [];
    for (const node of root.querySelectorAll(CODE_COMMENT_SELECTOR)) {
        if (!(node instanceof HTMLElement))
            continue;
        if (!node.closest('pre,[role="code"]'))
            continue;
        if (node.parentElement?.closest(CODE_COMMENT_SELECTOR))
            continue;
        if (isCodeAreaHidden(node))
            continue;
        const text = node.textContent ?? '';
        if (!extractCodeComments(text).length && !hasCommentFragmentText(text))
            continue;
        elements.push(node);
    }
    return elements;
}
export function collectPlainCodeBlocks(root: ParentNode): HTMLElement[] {
    const elements: HTMLElement[] = [];
    const check = (node: Element): void => {
        if (!(node instanceof HTMLElement))
            return;
        if (node.parentElement?.closest('pre'))
            return;
        if (node.querySelector(CODE_COMMENT_SELECTOR))
            return;
        if (isCodeAreaHidden(node))
            return;
        if (extractCodeComments(node.textContent ?? '').length === 0)
            return;
        elements.push(node);
    };
    if (root instanceof HTMLElement && root.matches('pre'))
        check(root);
    for (const node of root.querySelectorAll('pre'))
        check(node);
    return elements;
}
function isIdentifierLike(text: string): boolean {
    return /^[\w.@/-]+$/.test(text) && (/[._/@-]/.test(text) || !/[a-zA-Z]{2}/.test(text));
}
export function collectDiagramLabels(root: ParentNode): Element[] {
    const elements: Element[] = [];
    for (const node of root.querySelectorAll(DIAGRAM_LABEL_SELECTOR)) {
        if (node.parentElement?.closest(DIAGRAM_LABEL_SELECTOR))
            continue;
        if (node.closest('[hidden],[inert],[aria-hidden="true"],[translate="no"],.notranslate,[data-local-translate]'))
            continue;
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden')
            continue;
        const text = normalizedText(rawTextNodes(node), false);
        if (text.length < 2 || !/[\p{L}\p{N}]/u.test(text) || isIdentifierLike(text))
            continue;
        elements.push(node);
    }
    return elements;
}
export function changed(nodes: SourceText[]): boolean { return nodes.some(n => !n.node.isConnected || n.node.data !== (n.written ?? n.original)); }
export function restoreText(nodes: SourceText[]): void {
    for (const n of nodes) {
        if (n.written !== null && n.node.data === n.written)
            n.node.data = n.original;
        n.written = null;
    }
}
export function replaceText(nodes: SourceText[], translation: string): void {
    // Retain every element, text node, and listener. Inline text distribution cannot
    // preserve translated word-to-link alignment; bilingual mode retains that context.
    const target = Math.max(0, nodes.findIndex(n => !n.inlineCode));
    nodes.forEach((n, index) => { n.written = index === target ? translation : ''; n.node.data = n.written; });
}
export function splitText(text: string, max = 6000): string[] {
    const chunks: string[] = [];
    let rest = text;
    while (rest.length > max) {
        let cut = rest.lastIndexOf(' ', max);
        if (cut < max / 2)
            cut = max;
        if (/[\uD800-\uDBFF]/.test(rest.charAt(cut - 1)))
            cut--;
        chunks.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
    }
    if (rest)
        chunks.push(rest);
    return chunks;
}
