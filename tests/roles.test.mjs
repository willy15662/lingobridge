import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const dir = await mkdtemp(tmpdir() + '/translate-roles-test-');
async function bundle(path) {
    const outfile = dir + '/' + path.split('/').at(-1) + '.mjs';
    await build({ entryPoints: [path], outfile, bundle: true, platform: 'node', format: 'esm' });
    return import(pathToFileURL(outfile));
}

const {
    roleIdSchema,
    translationRoleSchema,
    BUILT_IN_ROLES,
    allRoles,
    resolveRole,
    composeRolePrompt,
    createCustomRoleId,
} = await bundle('src/core/roles.ts');
const { extractCodeComments, applyTranslatedComments } = await bundle('src/core/code-comments.ts');

process.on('exit', () => {
    void rm(dir, { recursive: true, force: true });
});

test('built-in roles expose all 8 presets with valid schemas and expected flags', () => {
    assert.equal(BUILT_IN_ROLES.length, 8);
    assert.deepEqual(
        BUILT_IN_ROLES.map(r => r.id),
        ['general', 'code-article', 'tech-markdown', 'academic', 'news-finance', 'business', 'literature', 'casual-social'],
    );
    for (const role of BUILT_IN_ROLES) {
        assert.equal(translationRoleSchema.safeParse(role).success, true, role.id);
        assert.equal(role.builtIn, true);
    }
    assert.equal(BUILT_IN_ROLES.find(r => r.id === 'code-article').translateCodeComments, true);
    assert.equal(BUILT_IN_ROLES.find(r => r.id === 'tech-markdown').translateCodeComments, true);
    assert.equal(BUILT_IN_ROLES.find(r => r.id === 'general').translateCodeComments, false);
    assert.equal(BUILT_IN_ROLES.find(r => r.id === 'literature').preserveInlineCode, false);
});

test('allRoles, resolveRole, composeRolePrompt, and createCustomRoleId obey boundaries and invariants', () => {
    const forged = { ...BUILT_IN_ROLES[0], id: 'code-article', name: 'Hijacked', builtIn: true };
    const custom = translationRoleSchema.parse({
        id: 'custom-rust',
        name: 'Rust Docs',
        description: 'Rust crates',
        prompt: 'Keep lifetimes untouched.',
        translateCodeComments: true,
        preserveInlineCode: true,
        builtIn: true,
    });
    const combined = allRoles([forged, custom]);
    assert.equal(combined.length, 9);
    assert.equal(combined.find(r => r.id === 'code-article').name, '程式碼文章（含註解翻譯）');
    assert.equal(combined.find(r => r.id === 'custom-rust').builtIn, false);

    assert.equal(resolveRole({ activeRole: 'custom-rust', customRoles: [custom] }).name, 'Rust Docs');
    assert.equal(resolveRole({ activeRole: 'non-existent', customRoles: [custom] }).id, 'general');

    const withCode = composeRolePrompt('Base prompt.', resolveRole({ activeRole: 'code-article' }));
    assert.match(withCode, /Base prompt\./);
    assert.match(withCode, /Code Article Translator/);
    assert.match(withCode, /`...`/);

    const withoutCode = composeRolePrompt('Base prompt.', resolveRole({ activeRole: 'literature' }));
    assert.match(withoutCode, /Literary/);
    assert.equal(withoutCode.includes('`...`'), false);

    const id1 = createCustomRoleId('我的角色', ['general']);
    assert.equal(roleIdSchema.safeParse(id1).success, true);
    assert.ok(id1.startsWith('custom-'));
    const id2 = createCustomRoleId('My Custom Role!', [id1, 'custom-my-custom-role']);
    assert.equal(id2, 'custom-my-custom-role-2');
    const longId = createCustomRoleId('a'.repeat(100), []);
    assert.ok(longId.length <= 64);
    assert.equal(roleIdSchema.safeParse(longId).success, true);
});

test('extractCodeComments ignores URLs, hex literals, shebangs, and preprocessor directives inside or outside strings', () => {
    const code = [
        '#!/usr/bin/env node',
        '#include <stdio.h>',
        '#define MAX 10',
        '#ifdef DEBUG',
        '#pragma once',
        '#endif',
        'const url = "https://example.com/a/b";',
        "const color = '#fff';",
        'const tpl = `visit https://foo.bar and #abcdef`;',
        'const esc = "quote \\" // not a comment";',
        'const rawUrl = https://example.com/path;',
        'const count = i--;',
        'git commit --amend --no-edit',
        '// ----',
        '// x',
        '// Initialize application state',
        'const port = 3000; // Default port',
        '# Load local configuration',
        '-- Select active users',
        '/* Enable feature flag */',
        '<!-- Main navigation -->',
    ].join('\n');

    const comments = extractCodeComments(code);
    assert.deepEqual(
        comments.map(c => c.body),
        [
            'Initialize application state',
            'Default port',
            'Load local configuration',
            'Select active users',
            'Enable feature flag',
            'Main navigation',
        ],
    );
});

test('extractCodeComments handles Rust lifetimes without swallowing trailing comments', () => {
    const rust = "fn head<'a>(items: &'a [i32]) -> Option<&'a i32> {\n    let x: &'a str = \"hi\"; // Return first item\n    None\n}";
    const comments = extractCodeComments(rust);
    assert.deepEqual(comments.map(c => c.body), ['Return first item']);
});

test('applyTranslatedComments renders bilingual and translated modes cleanly for line, trailing, and block comments', () => {
    const code = [
        '  // Compute sum',
        '  const sum = a + b; // Total value',
        '  /**',
        '   * Multi line',
        '   * doc comment',
        '   */',
        '  /* Inline block */',
        '  <!-- Section title -->',
    ].join('\n');

    const comments = extractCodeComments(code);
    assert.equal(comments.length, 5);
    const translations = ['計算總和', '總數值', '多行\n文件註解', '行內區塊', '章節標題'];

    const translated = applyTranslatedComments(code, comments, translations, 'translated');
    assert.equal(
        translated,
        [
            '  // 計算總和',
            '  const sum = a + b; // 總數值',
            '  /**',
            '   * 多行',
            '   * 文件註解',
            '   */',
            '  /* 行內區塊 */',
            '  <!-- 章節標題 -->',
        ].join('\n'),
    );

    const bilingual = applyTranslatedComments(code, comments, translations, 'bilingual');
    assert.equal(
        bilingual,
        [
            '  // Compute sum',
            '  // 計算總和',
            '  const sum = a + b; // Total value — 總數值',
            '  /**',
            '   * Multi line',
            '   * doc comment',
            '   * 多行',
            '   * 文件註解',
            '   */',
            '  /* Inline block — 行內區塊 */',
            '  <!-- Section title — 章節標題 -->',
        ].join('\n'),
    );
});
