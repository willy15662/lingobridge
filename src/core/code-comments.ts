export interface CodeComment {
    start: number;
    end: number;
    prefix: string;
    body: string;
    suffix: string;
    indent: string;
    multiline: boolean;
}

const NATURAL_LANGUAGE = /\p{L}{2,}/u;
const PREPROCESSOR = /^#[ \t]*(?:include|define|undef|ifdef|ifndef|if|elif|else|endif|pragma|error|warning|line|region|endregion)\b/;
const HEX_LITERAL = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?=[\s;,)}]|$)/i;

function lineStartOf(code: string, index: number): number {
    return code.lastIndexOf('\n', index - 1) + 1;
}

function lineEndOf(code: string, index: number): number {
    const lf = code.indexOf('\n', index);
    const cr = code.indexOf('\r', index);
    if (lf < 0 && cr < 0)
        return code.length;
    if (lf < 0)
        return cr;
    if (cr < 0)
        return lf;
    return Math.min(lf, cr);
}

function findTripleQuoteEnd(code: string, start: number, delim: '"""' | "'''"): number {
    let i = start + 3;
    while (i < code.length) {
        if (code[i] === '\\') {
            i += 2;
            continue;
        }
        if (code.startsWith(delim, i))
            return i + 3;
        i++;
    }
    return -1;
}

function findLineQuoteEnd(code: string, start: number, quote: '"' | "'"): number {
    let i = start + 1;
    while (i < code.length) {
        const ch = code[i];
        if (ch === '\\') {
            if (code[i + 1] === '\r' && code[i + 2] === '\n')
                i += 3;
            else
                i += 2;
            continue;
        }
        if (ch === '\n' || ch === '\r')
            return -1;
        if (ch === quote)
            return i + 1;
        i++;
    }
    return -1;
}

function findTemplateEnd(code: string, start: number): number {
    let i = start + 1;
    while (i < code.length) {
        if (code[i] === '\\') {
            i += 2;
            continue;
        }
        if (code[i] === '`')
            return i + 1;
        i++;
    }
    return -1;
}

function parseLineComment(code: string, start: number, lineEnd: number, prefixPattern: RegExp): CodeComment | null {
    const raw = code.slice(start, lineEnd);
    const prefix = prefixPattern.exec(raw)?.[0] ?? '';
    const rest = raw.slice(prefix.length);
    const trailing = /[ \t]+$/.exec(rest)?.[0] ?? '';
    const body = rest.slice(0, rest.length - trailing.length);
    if (!NATURAL_LANGUAGE.test(body))
        return null;
    const indent = /^[ \t]*/.exec(code.slice(lineStartOf(code, start), start))?.[0] ?? '';
    return { start, end: lineEnd, prefix, body, suffix: trailing, indent, multiline: false };
}

function parseBlockComment(code: string, start: number, end: number, openDelim: string, closeDelim: string): CodeComment | null {
    const raw = code.slice(start, end);
    const inner = raw.slice(openDelim.length, raw.length - closeDelim.length);
    const indent = /^[ \t]*/.exec(code.slice(lineStartOf(code, start), start))?.[0] ?? '';

    if (!inner.includes('\n')) {
        const lead = /^[ \t]+/.exec(inner)?.[0] ?? '';
        const afterLead = inner.slice(lead.length);
        const trail = /[ \t]+$/.exec(afterLead)?.[0] ?? '';
        const body = afterLead.slice(0, afterLead.length - trail.length);
        if (!NATURAL_LANGUAGE.test(body))
            return null;
        return { start, end, prefix: openDelim + lead, body, suffix: trail + closeDelim, indent, multiline: false };
    }

    const eol = inner.includes('\r\n') ? '\r\n' : '\n';
    const lines = inner.split(/\r?\n/);
    const isStarBlock = openDelim.startsWith('/*');
    const stripDecor = (line: string): string => isStarBlock ? line.replace(/^[ \t]*\*[ \t]?/, '').trim() : line.trim();

    let firstIdx = lines.findIndex(line => stripDecor(line).length > 0);
    if (firstIdx < 0)
        return null;
    let lastIdx = lines.length - 1;
    while (lastIdx > firstIdx && stripDecor(lines[lastIdx] ?? '').length === 0)
        lastIdx--;

    const firstLine = lines[firstIdx] ?? '';
    const firstMargin = firstIdx === 0
        ? (/^[ \t]*/.exec(firstLine)?.[0] ?? '')
        : (/^[ \t]*(?:\*[ \t]*)?/.exec(firstLine)?.[0] ?? '');
    const prefix = firstIdx === 0
        ? openDelim + firstMargin
        : openDelim + lines.slice(0, firstIdx).join(eol) + eol + firstMargin;

    const lastLine = lines[lastIdx] ?? '';
    const lastTrail = lastIdx === lines.length - 1 ? (/[ \t]+$/.exec(lastLine)?.[0] ?? '') : '';
    const suffix = lastIdx === lines.length - 1
        ? lastTrail + closeDelim
        : eol + lines.slice(lastIdx + 1).join(eol) + closeDelim;

    const bodyLines: string[] = [];
    for (let idx = firstIdx; idx <= lastIdx; idx++) {
        const line = lines[idx] ?? '';
        if (idx === firstIdx) {
            bodyLines.push(line.slice(firstMargin.length).trimEnd());
        } else {
            const cleaned = isStarBlock ? line.replace(/^[ \t]*\*[ \t]?/, '').trim() : line.trim();
            bodyLines.push(cleaned);
        }
    }
    const body = bodyLines.join('\n').trim();
    if (!NATURAL_LANGUAGE.test(body))
        return null;

    return { start, end, prefix, body, suffix, indent, multiline: true };
}

export function extractCodeComments(code: string): CodeComment[] {
    const comments: CodeComment[] = [];
    let i = 0;

    while (i < code.length) {
        if (code.startsWith('"""', i)) {
            const end = findTripleQuoteEnd(code, i, '"""');
            i = end > 0 ? end : i + 3;
            continue;
        }
        if (code.startsWith("'''", i)) {
            const end = findTripleQuoteEnd(code, i, "'''");
            i = end > 0 ? end : i + 3;
            continue;
        }
        const ch = code[i];
        if (ch === '"' || ch === "'") {
            const end = findLineQuoteEnd(code, i, ch);
            i = end > 0 ? end : i + 1;
            continue;
        }
        if (ch === '`') {
            const end = findTemplateEnd(code, i);
            i = end > 0 ? end : i + 1;
            continue;
        }

        if (code.startsWith('<!--', i)) {
            const close = code.indexOf('-->', i + 4);
            if (close >= 0) {
                const parsed = parseBlockComment(code, i, close + 3, '<!--', '-->');
                if (parsed)
                    comments.push(parsed);
                i = close + 3;
                continue;
            }
        }

        if (code.startsWith('/*', i)) {
            const close = code.indexOf('*/', i + 2);
            if (close >= 0) {
                const openDelim = code.startsWith('/**', i) && close >= i + 3 ? '/**' : '/*';
                const parsed = parseBlockComment(code, i, close + 2, openDelim, '*/');
                if (parsed)
                    comments.push(parsed);
                i = close + 2;
                continue;
            }
        }

        if (code.startsWith('//', i)) {
            const prev = code[i - 1];
            const prev2 = code[i - 2];
            const next = code[i + 2];
            if (prev === ':' && prev2 && /[a-z]/i.test(prev2) && next && !/[\s\r\n]/.test(next)) {
                i += 2;
                continue;
            }
            const end = lineEndOf(code, i);
            const parsed = parseLineComment(code, i, end, /^\/\/\/?[ \t]*/);
            if (parsed)
                comments.push(parsed);
            i = end;
            continue;
        }

        if (ch === '#') {
            const prev = code[i - 1];
            if ((i === 0 || (prev !== undefined && /[ \t\r\n]/.test(prev))) && code[i + 1] !== '!') {
                const end = lineEndOf(code, i);
                const raw = code.slice(i, end);
                if (!PREPROCESSOR.test(raw) && !HEX_LITERAL.test(raw) && !/^#[\w-]+\s*[{,]/.test(raw)) {
                    const parsed = parseLineComment(code, i, end, /^#+[ \t]*/);
                    if (parsed)
                        comments.push(parsed);
                }
                i = end;
                continue;
            }
        }

        if (code.startsWith('--', i)) {
            const prev = code[i - 1];
            if (i === 0 || (prev !== undefined && /[ \t\r\n]/.test(prev))) {
                const end = lineEndOf(code, i);
                const raw = code.slice(i, end);
                if (/^--+[ \t]+\S/.test(raw) && !/^--[ \t]+--[a-z0-9_-]+/i.test(raw)) {
                    const parsed = parseLineComment(code, i, end, /^--+[ \t]*/);
                    if (parsed)
                        comments.push(parsed);
                    i = end;
                    continue;
                }
            }
        }

        i++;
    }

    return comments;
}

function blockLinePrefix(comment: CodeComment, raw: string): string {
    if (comment.prefix.includes('\n'))
        return comment.prefix.split(/\r?\n/).pop() ?? comment.indent;
    const secondLine = raw.split(/\r?\n/)[1];
    if (secondLine !== undefined)
        return /^[ \t]*(?:\*[ \t]*)?/.exec(secondLine)?.[0] ?? comment.indent;
    return comment.indent + (comment.prefix.startsWith('/*') ? ' * ' : '  ');
}

function sanitizeBlockTranslation(text: string, isHtml: boolean): string {
    return isHtml ? text.replaceAll('-->', '—>') : text.replaceAll('*/', '* /');
}

export function applyTranslatedComments(
    code: string,
    comments: readonly CodeComment[],
    translations: readonly string[],
    mode: 'bilingual' | 'translated',
): string {
    if (!comments.length)
        return code;
    const eol = code.includes('\r\n') ? '\r\n' : '\n';
    const parts: string[] = [];
    let cursor = 0;

    for (let index = 0; index < comments.length; index++) {
        const comment = comments[index];
        if (!comment)
            continue;
        parts.push(code.slice(cursor, comment.start));
        const raw = code.slice(comment.start, comment.end);
        const translated = translations[index]?.trim() ?? '';

        if (!translated || translated === comment.body.trim()) {
            parts.push(raw);
            cursor = comment.end;
            continue;
        }

        const isBlock = comment.prefix.startsWith('/*') || comment.prefix.startsWith('<!--');
        const isHtml = comment.prefix.startsWith('<!--');
        const isTrailingInline = code.slice(lineStartOf(code, comment.start), comment.start).trim().length > 0;

        if (mode === 'translated') {
            if (isBlock) {
                const safe = sanitizeBlockTranslation(translated, isHtml);
                if (!comment.multiline) {
                    parts.push(comment.prefix + safe.replace(/\r?\n/g, ' ') + comment.suffix);
                } else {
                    const linePrefix = blockLinePrefix(comment, raw);
                    parts.push(comment.prefix + safe.split(/\r?\n/).join(eol + linePrefix) + comment.suffix);
                }
            } else if (isTrailingInline) {
                parts.push(comment.prefix + translated.replace(/\r?\n/g, ' ') + comment.suffix);
            } else {
                const formatted = translated.split(/\r?\n/).join(eol + comment.indent + comment.prefix);
                parts.push(comment.prefix + formatted + comment.suffix);
            }
        } else {
            if (isBlock) {
                const safe = sanitizeBlockTranslation(translated, isHtml);
                const head = raw.slice(0, raw.length - comment.suffix.length);
                if (!comment.multiline) {
                    parts.push(head + ' — ' + safe.replace(/\r?\n/g, ' ') + comment.suffix);
                } else {
                    const linePrefix = blockLinePrefix(comment, raw);
                    const appended = safe.split(/\r?\n/).map(line => eol + linePrefix + line).join('');
                    parts.push(head + appended + comment.suffix);
                }
            } else if (isTrailingInline) {
                const head = raw.slice(0, raw.length - comment.suffix.length);
                parts.push(head + ' — ' + translated.replace(/\r?\n/g, ' ') + comment.suffix);
            } else {
                const added = translated.split(/\r?\n/).map(line => eol + comment.indent + comment.prefix + line).join('');
                parts.push(raw + added);
            }
        }

        cursor = comment.end;
    }

    parts.push(code.slice(cursor));
    return parts.join('');
}
