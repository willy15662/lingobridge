import { applyTranslatedComments, extractCodeComments, type CodeComment } from '../core/code-comments';
import { resolveRole, type TranslationRole } from '../core/roles';
import { ImageTranslator } from './images';
import { WordLookup } from './lookup';
import { translateSubtitles } from '../core/messages';
import { applyTranslationStyle, maskStyles } from '../core/styles';
import { translationDirection } from './interaction';
import { type Mode, type PublicSettings, sitePolicy } from '../core/settings';
import {
    candidate,
    changed,
    CODE_COMMENT_SELECTOR,
    collectBlocks,
    collectCodeCommentElements,
    collectDiagramLabels,
    collectPlainCodeBlocks,
    compactTranslation,
    normalizedText,
    OWN_ATTRIBUTE,
    rawTextNodes,
    renderTranslationContent,
    replaceText,
    restoreText,
    sourceNodes,
    splitText,
    type SourceText,
} from './dom';
import { TranslationPanel } from './panel';
import { SubtitleTranslator } from './subtitles';

type ResultState = {
    kind: 'idle';
} | {
    kind: 'pending';
} | {
    kind: 'ready';
    texts: string[];
} | {
    kind: 'error';
};

interface CommentFragment {
    prefix: string;
    body: string;
    suffix: string;
}

type Block = {
    kind: 'prose';
    element: HTMLElement;
    nodes: SourceText[];
    sources: string[];
    result: ResultState;
    output: HTMLElement | null;
    revision: number;
} | {
    kind: 'code-comment';
    element: HTMLElement;
    nodes: SourceText[];
    raw: string;
    comments: CodeComment[];
    fragment: CommentFragment | null;
    sources: string[];
    result: ResultState;
    output: HTMLElement | null;
    revision: number;
} | {
    kind: 'code-block';
    element: HTMLElement;
    nodes: SourceText[];
    raw: string;
    comments: CodeComment[];
    sources: string[];
    result: ResultState;
    output: HTMLElement | null;
    revision: number;
} | {
    kind: 'diagram-label';
    element: Element;
    nodes: SourceText[];
    sources: string[];
    originalTitle: string | null;
    result: ResultState;
    output: HTMLElement | null;
    revision: number;
};

function commentsUnchanged(comments: readonly CodeComment[], translations: readonly string[]): boolean {
    return comments.every((comment, idx) => {
        const tr = translations[idx]?.trim() ?? '';
        return !tr || tr === comment.body.trim();
    });
}

function parseCommentFragment(raw: string): CommentFragment | null {
    const match = /^([ \t]*(?:\*[ \t]?)?)([\s\S]*?)([ \t]*)$/.exec(raw);
    if (!match)
        return null;
    const prefix = match[1] ?? '';
    const body = (match[2] ?? '').trim();
    const suffix = match[3] ?? '';
    return /\p{L}{2,}/u.test(body) ? { prefix, body, suffix } : null;
}

function commentSpanLinePrefix(element: HTMLElement): string {
    const container = element.closest('pre,[role="code"]');
    if (!container)
        return '';
    const range = document.createRange();
    range.setStart(container, 0);
    range.setEndBefore(element);
    const before = range.toString();
    const lastNl = before.lastIndexOf('\n');
    return lastNl >= 0 ? before.slice(lastNl + 1) : before;
}

export class PageTranslator {
    private mode: Mode = 'original';
    private epoch = 0;
    private blocks = new Map<Element, Block>();
    private visible = new Set<Element>();
    private pending = new Set<Block>();
    private flushing = false;
    private scanTimer: number | null = null;
    private scrollTimer: number | null = null;
    private stopped = false;
    private explicitPage = false;
    private lastUrl = location.href;
    private role: TranslationRole;
    private readonly panel = new TranslationPanel();
    private readonly themeStyles = document.createElement('style');
    private readonly lookup: WordLookup;
    private readonly subtitles: SubtitleTranslator;
    private readonly images: ImageTranslator;
    private readonly intersections: IntersectionObserver;
    private readonly mutations: MutationObserver;
    private readonly navigationTimer: number;

    constructor(private settings: PublicSettings, private readonly translate: (texts: string[]) => Promise<string[]>, subtitleTranslate = translateSubtitles) {
        this.role = resolveRole(settings);
        this.lookup = new WordLookup(() => this.settings);
        this.themeStyles.setAttribute(OWN_ATTRIBUTE, 'styles');
        this.themeStyles.textContent = maskStyles;
        document.documentElement.append(this.themeStyles);
        this.subtitles = new SubtitleTranslator(subtitleTranslate, () => this.settings.batchSize);
        this.images = new ImageTranslator(() => this.settings);
        this.intersections = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    this.visible.add(entry.target);
                    const block = this.blocks.get(entry.target);
                    if (block)
                        this.enqueue(block);
                }
                else
                    this.visible.delete(entry.target);
            }
        }, { rootMargin: '200px' });
        this.mutations = new MutationObserver(records => {
            if (!this.explicitPage && this.mode !== 'original' && this.mediaPage()) this.setMode('original', false);
            if (this.mode !== 'original' && records.some(record => !this.ownedMutation(record))) this.scheduleScan();
        });
        this.mutations.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'inert', 'aria-hidden', 'contenteditable', 'translate'] });
        document.addEventListener('keydown', this.keyDown, true);
        window.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
        this.navigationTimer = window.setInterval(() => {
            if (location.href !== this.lastUrl) {
                this.lastUrl = location.href;
                this.subtitles.stop(); this.images.stop();
                this.reset(this.settings, 'original', false);
                if (sitePolicy(location.hostname, this.settings) === 'auto' && !this.mediaPage()) this.setMode(this.settings.mode, false);
            }
        }, 750);
        this.syncSubtitles();
        if (sitePolicy(location.hostname, settings) === 'auto' && !this.mediaPage()) this.setMode(settings.mode, false);
    }

    private mediaPage(): boolean {
        return this.settings.images || !!document.querySelector('video') || /(^|\.)youtube\.com$/.test(location.hostname) && location.pathname === '/watch';
    }

    private syncSubtitles(): void {
        if (this.settings.subtitles && sitePolicy(location.hostname, this.settings) !== 'blocked') this.subtitles.start();
        else this.subtitles.stop();
        if (this.settings.images && sitePolicy(location.hostname, this.settings) !== 'blocked') this.images.start();
        else this.images.stop();
    }

    private ownedMutation(record: MutationRecord): boolean {
        const element = record.target instanceof Element ? record.target : record.target.parentElement;
        if (element?.closest(`[${OWN_ATTRIBUTE}]`))
            return true;
        if (record.type === 'childList')
            return Array.from(record.addedNodes).concat(Array.from(record.removedNodes)).every(node => node instanceof Element && node.hasAttribute(OWN_ATTRIBUTE));
        // Translation-only mode changes existing text nodes. These writes are expected.
        if (record.type === 'characterData' && record.target instanceof Text) {
            for (const block of this.blocks.values())
                if (block.nodes.some(n => n.node === record.target && n.node.data === (n.written ?? n.original)))
                    return true;
        }
        return false;
    }

    private readonly onScroll = (): void => {
        if (this.mode === 'original' || this.stopped || this.scrollTimer !== null)
            return;
        this.scrollTimer = window.setTimeout(() => {
            this.scrollTimer = null;
            if (this.mode === 'original' || this.stopped)
                return;
            const margin = 200;
            const height = window.innerHeight || document.documentElement.clientHeight;
            for (const block of this.blocks.values()) {
                if (block.result.kind !== 'idle' || !block.element.isConnected)
                    continue;
                const rect = block.element.getBoundingClientRect();
                if (rect.width === 0 && rect.height === 0)
                    continue;
                if (rect.bottom >= -margin && rect.top <= height + margin) {
                    this.visible.add(block.element);
                    this.enqueue(block);
                }
            }
        }, 200);
    };

    private scheduleScan(): void {
        if (this.scanTimer !== null || this.stopped)
            return;
        this.scanTimer = window.setTimeout(() => { this.scanTimer = null; this.scan(); }, 100);
    }

    private restoreDiagramTitle(block: Extract<Block, { kind: 'diagram-label' }>): void {
        if (block.element instanceof HTMLElement) {
            if (block.originalTitle === null)
                block.element.removeAttribute('title');
            else
                block.element.title = block.originalTitle;
        }
    }

    private discard(block: Block): void {
        block.revision++;
        restoreText(block.nodes);
        if (block.kind === 'diagram-label')
            this.restoreDiagramTitle(block);
        block.output?.remove();
        this.intersections.unobserve(block.element);
        this.visible.delete(block.element);
        this.pending.delete(block);
        this.blocks.delete(block.element);
    }

    private nodesChanged(block: Block, freshNodes: SourceText[]): boolean {
        if (changed(block.nodes))
            return true;
        if (block.nodes.some(n => !block.element.contains(n.node)))
            return true;
        return freshNodes.some(n => !block.nodes.some(known => known.node === n.node));
    }

    private scan(): void {
        if (this.stopped)
            return;
        for (const block of this.blocks.values()) {
            if (!block.element.isConnected) {
                this.discard(block);
                continue;
            }
            if (block.kind === 'prose') {
                const freshNodes = sourceNodes(block.element);
                if (this.nodesChanged(block, freshNodes)) {
                    restoreText(block.nodes);
                    block.output?.remove();
                    block.output = null;
                    block.nodes = freshNodes;
                    const text = normalizedText(freshNodes, this.role.preserveInlineCode);
                    block.sources = text ? [text] : [];
                    block.revision++;
                    block.result = { kind: 'idle' };
                }
                if (!candidate(block.element)) {
                    this.discard(block);
                    continue;
                }
            } else if (block.kind === 'diagram-label') {
                const freshNodes = rawTextNodes(block.element);
                if (this.nodesChanged(block, freshNodes)) {
                    this.discard(block);
                    continue;
                }
            } else {
                if (!this.role.translateCodeComments) {
                    this.discard(block);
                    continue;
                }
                if (block.kind === 'code-block' && block.element.querySelector(CODE_COMMENT_SELECTOR)) {
                    this.discard(block);
                    continue;
                }
                const freshNodes = rawTextNodes(block.element);
                if (this.nodesChanged(block, freshNodes)) {
                    this.discard(block);
                    continue;
                }
            }
            // A framework owns its children. Do not fight it by repeatedly reinserting
            // output it removed. A source change or explicit mode switch renders again.
        }
        if (this.mode !== 'original') {
            for (const element of collectBlocks(document.body))
                this.trackProse(element);
            for (const element of collectDiagramLabels(document.body))
                this.trackDiagramLabel(element);
            if (this.role.translateCodeComments) {
                for (const element of collectCodeCommentElements(document.body))
                    this.trackCodeComment(element);
                for (const element of collectPlainCodeBlocks(document.body))
                    this.trackCodeBlock(element);
            }
        }
        for (const block of this.blocks.values())
            if (this.visible.has(block.element))
                this.enqueue(block);
    }

    private trackProse(element: HTMLElement): Block {
        const prior = this.blocks.get(element);
        if (prior)
            return prior;
        const nodes = sourceNodes(element);
        const text = normalizedText(nodes, this.role.preserveInlineCode);
        const block: Block = { kind: 'prose', element, nodes, sources: text ? [text] : [], result: { kind: 'idle' }, output: null, revision: 0 };
        this.blocks.set(element, block);
        this.intersections.observe(element);
        return block;
    }

    private trackDiagramLabel(element: Element): Block | null {
        const prior = this.blocks.get(element);
        if (prior)
            return prior;
        const nodes = rawTextNodes(element);
        const text = normalizedText(nodes, false);
        if (!text)
            return null;
        const originalTitle = element instanceof HTMLElement && element.hasAttribute('title') ? element.title : null;
        const block: Block = { kind: 'diagram-label', element, nodes, sources: [text], originalTitle, result: { kind: 'idle' }, output: null, revision: 0 };
        this.blocks.set(element, block);
        this.intersections.observe(element);
        return block;
    }

    private trackCodeComment(element: HTMLElement): Block | null {
        const prior = this.blocks.get(element);
        if (prior)
            return prior;
        const nodes = rawTextNodes(element);
        const raw = nodes.map(n => n.original).join('');
        const comments = extractCodeComments(raw);
        const fragment = comments.length ? null : parseCommentFragment(raw);
        const sources = comments.length ? comments.map(c => c.body) : fragment ? [fragment.body] : [];
        if (!sources.length)
            return null;
        const block: Block = { kind: 'code-comment', element, nodes, raw, comments, fragment, sources, result: { kind: 'idle' }, output: null, revision: 0 };
        this.blocks.set(element, block);
        this.intersections.observe(element);
        return block;
    }

    private trackCodeBlock(element: HTMLElement): Block | null {
        const prior = this.blocks.get(element);
        if (prior)
            return prior;
        const nodes = rawTextNodes(element);
        const raw = nodes.map(n => n.original).join('');
        const comments = extractCodeComments(raw);
        if (!comments.length)
            return null;
        const block: Block = { kind: 'code-block', element, nodes, raw, comments, sources: comments.map(c => c.body), result: { kind: 'idle' }, output: null, revision: 0 };
        this.blocks.set(element, block);
        this.intersections.observe(element);
        return block;
    }

    private enqueue(block: Block): void {
        if (sitePolicy(location.hostname, this.settings) === 'blocked' || !block.sources.length || block.result.kind !== 'idle' || this.mode === 'original')
            return;
        this.pending.add(block);
        void this.flush();
    }

    private async translateLong(texts: string[], current: () => boolean = () => true): Promise<string[]> {
        const maxChunkCharacters = 6000;
        const maxRequestCharacters = 60000;
        const parts = texts.map(text => splitText(text, maxChunkCharacters));
        const all = parts.flat();
        const translated: string[] = [];
        const batchSize = Math.min(this.settings.batchSize, Math.floor(maxRequestCharacters / maxChunkCharacters));
        for (let start = 0; start < all.length; start += batchSize) {
            if (!current()) throw new Error('翻譯已停止。');
            const batch = all.slice(start, start + batchSize);
            const results = await this.translate(batch);
            if (results.length !== batch.length)
                throw new Error('翻譯結果數量不符，請重試。');
            translated.push(...results);
        }
        let offset = 0;
        return parts.map(part => { const value = translated.slice(offset, offset + part.length).join(' '); offset += part.length; return value; });
    }

    private async flush(): Promise<void> {
        if (this.flushing)
            return;
        this.flushing = true;
        try {
            while (this.pending.size) {
                const ordered = Array.from(this.pending).sort((a, b) => Number(this.visible.has(b.element)) - Number(this.visible.has(a.element)));
                const batch = ordered.slice(0, this.settings.batchSize);
                const epoch = this.epoch;
                const requests = batch.map(block => ({ block, revision: block.revision }));
                for (const block of batch) {
                    this.pending.delete(block);
                    block.result = { kind: 'pending' };
                }
                try {
                    const flatSources = batch.flatMap(block => block.sources);
                    const translated = await this.translateLong(flatSources, () => epoch === this.epoch && !this.stopped);
                    let offset = 0;
                    for (const { block, revision } of requests) {
                        const slice = translated.slice(offset, offset + block.sources.length);
                        offset += block.sources.length;
                        if (slice.length !== block.sources.length || epoch !== this.epoch || revision !== block.revision || !block.element.isConnected)
                            continue;
                        if (changed(block.nodes)) {
                            block.result = { kind: 'idle' };
                            this.scheduleScan();
                            continue;
                        }
                        if (block.kind === 'prose' || block.kind === 'diagram-label') {
                            const text = slice[0] ?? '';
                            const source = block.sources[0] ?? '';
                            block.result = { kind: 'ready', texts: [text.trim() === source.trim() ? '' : text] };
                        } else {
                            block.result = { kind: 'ready', texts: slice };
                        }
                        this.render(block);
                    }
                }
                catch (error) {
                    for (const { block, revision } of requests)
                        if (epoch === this.epoch && revision === block.revision) {
                            block.result = { kind: 'error' };
                            this.renderError(block);
                        }
                    if (epoch === this.epoch)
                        this.panel.show(error instanceof Error ? error.message : '翻譯失敗，請檢查服務設定。');
                }
            }
        }
        finally {
            this.flushing = false;
        }
    }

    private makeProseOutput(block: Extract<Block, { kind: 'prose' }>): HTMLElement {
        const output = document.createElement('span');
        output.setAttribute(OWN_ATTRIBUTE, 'result');
        output.lang = this.settings.target;
        output.dir = translationDirection(this.settings.target);
        applyTranslationStyle(output, this.settings.style);
        const source = block.sources[0] ?? '';
        if (compactTranslation(block.element, source)) {
            Object.assign(output.style, { display: 'inline', margin: '0', marginInlineStart: '0.5em', lineHeight: 'inherit', whiteSpace: 'inherit', overflowWrap: 'normal' });
            // Keep the translation with the source label, inside any block/flex
            // wrappers the site uses, rather than introducing a new layout item.
            const label = [...block.nodes].reverse().find(node => /\p{L}/u.test(node.original))?.node.parentElement;
            (label && block.element.contains(label) ? label : block.element).append(output);
        } else {
            block.element.append(output);
        }
        block.output = output;
        return output;
    }

    private makeCodeCommentOutput(element: HTMLElement, text: string): HTMLSpanElement {
        const output = document.createElement('span');
        output.setAttribute(OWN_ATTRIBUTE, 'result');
        output.lang = this.settings.target;
        output.dir = translationDirection(this.settings.target);
        Object.assign(output.style, {
            display: 'inline',
            fontStyle: 'italic',
            opacity: '0.88',
            whiteSpace: 'pre',
            color: this.settings.style.theme === 'plain' ? 'inherit' : this.settings.style.color,
        });
        output.textContent = text;
        element.after(output);
        return output;
    }

    private renderCodeComment(block: Extract<Block, { kind: 'code-comment' }>, translations: readonly string[]): void {
        if (block.comments.length) {
            if (commentsUnchanged(block.comments, translations))
                return;
            if (this.mode === 'translated') {
                replaceText(block.nodes, applyTranslatedComments(block.raw, block.comments, translations, 'translated'));
                return;
            }
            const first = block.comments[0];
            if (!first)
                return;
            const tr = translations.map(t => t.trim()).filter(Boolean).join(' ');
            const lineBefore = commentSpanLinePrefix(block.element);
            const standalone = lineBefore.trim().length === 0 && !block.raw.includes('\n');
            const trimmedRaw = block.raw.trimEnd();
            let text: string;
            if (trimmedRaw.endsWith('*/'))
                text = standalone ? `\n${lineBefore}/* ${tr} */` : ` /* ${tr} */`;
            else if (trimmedRaw.endsWith('-->'))
                text = standalone ? `\n${lineBefore}<!-- ${tr} -->` : ` <!-- ${tr} -->`;
            else if (standalone)
                text = `\n${lineBefore}${first.prefix}${tr.replace(/\r?\n/g, `\n${lineBefore}${first.prefix}`)}`;
            else
                text = ` — ${tr.replace(/\r?\n/g, ' ')}`;
            block.output = this.makeCodeCommentOutput(block.element, text);
            return;
        }

        const fragment = block.fragment;
        const tr = translations[0]?.trim() ?? '';
        if (!fragment || !tr || tr === fragment.body)
            return;
        if (this.mode === 'translated') {
            replaceText(block.nodes, fragment.prefix + tr.replace(/\r?\n/g, ' ') + fragment.suffix);
            return;
        }
        const lineBefore = commentSpanLinePrefix(block.element);
        const standalone = lineBefore.trim().length === 0;
        const text = standalone ? `\n${lineBefore}${fragment.prefix}${tr.replace(/\r?\n/g, ' ')}` : ` — ${tr.replace(/\r?\n/g, ' ')}`;
        block.output = this.makeCodeCommentOutput(block.element, text);
    }

    private renderCodeBlock(block: Extract<Block, { kind: 'code-block' }>, translations: readonly string[]): void {
        if (commentsUnchanged(block.comments, translations))
            return;
        if (this.mode === 'translated') {
            replaceText(block.nodes, applyTranslatedComments(block.raw, block.comments, translations, 'translated'));
            return;
        }
        const output = document.createElement('pre');
        output.setAttribute(OWN_ATTRIBUTE, 'result');
        output.lang = this.settings.target;
        output.dir = translationDirection(this.settings.target);
        applyTranslationStyle(output, this.settings.style);
        Object.assign(output.style, {
            fontFamily: getComputedStyle(block.element).fontFamily || 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            whiteSpace: 'pre',
            overflowX: 'auto',
            ...(this.settings.style.theme === 'plain' ? { background: 'rgba(127, 127, 127, 0.08)', padding: '0.75em 1em', borderRadius: '6px' } : {}),
        });
        output.textContent = applyTranslatedComments(block.raw, block.comments, translations, 'bilingual');
        block.element.after(output);
        block.output = output;
    }

    private render(block: Block): void {
        block.output?.remove();
        block.output = null;
        restoreText(block.nodes);
        if (block.kind === 'diagram-label')
            this.restoreDiagramTitle(block);
        if (block.result.kind !== 'ready')
            return;
        if (block.kind === 'prose') {
            const text = block.result.texts[0] ?? '';
            if (!text)
                return;
            if (this.mode === 'translated')
                replaceText(block.nodes, text);
            else if (this.mode !== 'original')
                renderTranslationContent(this.makeProseOutput(block), text, this.role.preserveInlineCode);
            return;
        }
        if (this.mode === 'original')
            return;
        if (block.kind === 'diagram-label') {
            const text = block.result.texts[0] ?? '';
            if (!text)
                return;
            replaceText(block.nodes, text);
            if (block.element instanceof HTMLElement)
                block.element.title = block.sources[0] ?? '';
            return;
        }
        if (block.kind === 'code-comment')
            this.renderCodeComment(block, block.result.texts);
        else
            this.renderCodeBlock(block, block.result.texts);
    }

    private renderError(block: Block): void {
        if (this.mode === 'original' || block.kind !== 'prose')
            return;
        block.output?.remove();
        const output = this.makeProseOutput(block);
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '翻譯失敗，點此重試';
        retry.style.cssText = 'font:inherit;color:inherit;background:transparent;border:0;cursor:pointer;text-decoration:underline';
        retry.onclick = event => { event.preventDefault(); event.stopPropagation(); output.remove(); block.output = null; block.result = { kind: 'idle' }; this.enqueue(block); };
        output.append(retry);
    }

    setMode(mode: Mode, explicit = true): void {
        this.explicitPage = explicit;
        this.epoch++;
        this.panel.close();
        this.lookup.close();
        this.pending.clear();
        this.mode = sitePolicy(location.hostname, this.settings) === 'blocked' || !explicit && this.mediaPage() ? 'original' : mode;
        for (const block of this.blocks.values()) {
            if (block.result.kind === 'pending' || block.result.kind === 'error')
                block.result = { kind: 'idle' };
            this.render(block);
        }
        if (this.mode !== 'original') this.scan();
    }

    getMode(): Mode { return this.mode; }

    status(): {
        mode: Mode;
        paragraphs: number;
        translated: number;
    } { return { mode: this.mode, paragraphs: this.blocks.size, translated: Array.from(this.blocks.values()).filter(block => block.result.kind === 'ready').length }; }

    reset(settings: PublicSettings, mode: Mode = this.mode, explicit = this.explicitPage): void {
        const restartMedia = this.settings.source !== settings.source || this.settings.target !== settings.target || this.settings.provider !== settings.provider || this.settings.subtitles !== settings.subtitles || this.settings.images !== settings.images || JSON.stringify(this.settings.blockSites) !== JSON.stringify(settings.blockSites);
        this.epoch++;
        this.pending.clear();
        for (const block of this.blocks.values())
            this.discard(block);
        this.settings = settings;
        this.role = resolveRole(settings);
        if (restartMedia) { this.subtitles.stop(); this.images.stop(); }
        this.syncSubtitles();
        this.setMode(mode, explicit);
    }

    async selection(text?: string): Promise<void> {
        if (this.stopped || sitePolicy(location.hostname, this.settings) === 'blocked')
            return;
        const selected = (text ?? window.getSelection()?.toString() ?? '').trim();
        if (!selected)
            return;
        if (selected.length > 12000) {
            this.panel.show('選取內容超過 12,000 字元，請分段翻譯。');
            return;
        }
        this.lookup.close();
        const epoch = this.epoch;
        await this.panel.translate(selected, texts => this.translateLong(texts, () => epoch === this.epoch && !this.stopped));
    }

    private readonly keyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') this.panel.close();
    };

    dispose(): void {
        this.lookup.dispose();
        this.stopped = true;
        this.epoch++;
        this.pending.clear();
        this.mutations.disconnect();
        this.intersections.disconnect();
        if (this.scanTimer !== null)
            clearTimeout(this.scanTimer);
        if (this.scrollTimer !== null)
            clearTimeout(this.scrollTimer);
        clearInterval(this.navigationTimer);
        for (const block of this.blocks.values())
            this.discard(block);
        this.subtitles.stop();
        this.images.stop();
        this.panel.close();
        this.themeStyles.remove();
        document.removeEventListener('keydown', this.keyDown, true);
        window.removeEventListener('scroll', this.onScroll, true);
    }
}
