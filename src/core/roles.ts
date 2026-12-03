import { z } from 'zod';

export const roleIdSchema = z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/i);

export const translationRoleSchema = z.object({
    id: roleIdSchema,
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(200).default(''),
    prompt: z.string().trim().min(1).max(4000),
    translateCodeComments: z.boolean().default(false),
    preserveInlineCode: z.boolean().default(true),
    builtIn: z.boolean().default(false),
});

export type TranslationRole = z.infer<typeof translationRoleSchema>;

const GENERAL_ROLE: TranslationRole = {
    id: 'general',
    name: '通用閱讀',
    description: '平衡流暢與忠實度，適合一般文章、部落格與日常網頁閱讀。',
    prompt: 'Role: General Reading Translator. Produce natural, fluent, and accurate translations that match the tone and structure of the source text without adding or omitting meaning. Use idiomatic phrasing as native speakers actually talk; keep common English tech terms that readers normally keep in English (e.g., bug, API, PR, prompt, token, CLI, UI) rather than awkward literal translations such as "臭蟲" for "bug".',
    translateCodeComments: false,
    preserveInlineCode: true,
    builtIn: true,
};

export const BUILT_IN_ROLES: readonly TranslationRole[] = [
    GENERAL_ROLE,
    {
        id: 'code-article',
        name: '程式碼文章（含註解翻譯）',
        description: '適合程式教學與工程部落格；翻譯文章與程式碼註解，保留語法與識別字。',
        prompt: 'Role: Code Article Translator. Translate prose and code comments naturally for software engineers while preserving code syntax, identifiers, symbol names, API names, CLI commands, file paths, and backticked inline code verbatim. Use idiomatic developer terminology and keep everyday English engineering terms (e.g., bug, PR, commit, branch, merge, diff, repo, prompt, token, lint, build, deploy, API, CLI, hook) naturally instead of literal textbook translations such as "臭蟲" for "bug".',
        translateCodeComments: true,
        preserveInlineCode: true,
        builtIn: true,
    },
    {
        id: 'tech-markdown',
        name: '軟體技術文件（GitHub / .md）',
        description: '專為 GitHub README、API 文件與 Markdown 設計，保留語法與技術術語。',
        prompt: 'Role: Software Technical Documentation Translator (GitHub / Markdown). Translate documentation clearly, concisely, and idiomatically for software developers while preserving Markdown syntax, headings, links, badges, inline `code`, CLI flags, file paths, URLs, and standard technical terminology. Keep common developer terms in English where natural (e.g., bug, PR, issue, commit, branch, repo, prompt, token, CLI, API, plugin, build, deploy) rather than stiff literal translations like "臭蟲" for "bug".',
        translateCodeComments: true,
        preserveInlineCode: true,
        builtIn: true,
    },
    {
        id: 'academic',
        name: '學術論文',
        description: '使用嚴謹精確的學術用語，保留引用標記與專業術語。',
        prompt: 'Role: Academic Paper Translator. Use formal, precise scholarly terminology. Preserve citations, equation and figure references, definitions, and nuanced claims accurately.',
        translateCodeComments: false,
        preserveInlineCode: true,
        builtIn: true,
    },
    {
        id: 'news-finance',
        name: '新聞與財經',
        description: '精準傳達時事報導、數據、機構名稱與市場財經術語。',
        prompt: 'Role: News and Financial Journalism Translator. Maintain an objective, journalistic tone. Preserve figures, dates, company and institution names, ticker symbols, and standard financial terminology accurately.',
        translateCodeComments: false,
        preserveInlineCode: true,
        builtIn: true,
    },
    {
        id: 'business',
        name: '商務郵件與職場',
        description: '自然得體的專業商務語氣，適合郵件往來、提案與工作溝通。',
        prompt: 'Role: Business and Workplace Communication Translator. Use polite, clear, and professional phrasing appropriate for business emails, proposals, and team collaboration.',
        translateCodeComments: false,
        preserveInlineCode: true,
        builtIn: true,
    },
    {
        id: 'literature',
        name: '小說與文學',
        description: '重視文采、節奏、人物對話口吻與修辭意境的文學翻譯。',
        prompt: 'Role: Literary and Fiction Translator. Preserve narrative voice, rhythm, imagery, emotional subtext, and natural character dialogue rather than translating word for word.',
        translateCodeComments: false,
        preserveInlineCode: false,
        builtIn: true,
    },
    {
        id: 'casual-social',
        name: '社群與口語',
        description: '貼近日常口語、論壇與社群貼文的語氣與網路表達。',
        prompt: 'Role: Social Media and Conversational Translator. Use natural, idiomatic everyday language that captures casual tone, humor, and conversational nuance clearly. Keep common loanwords and tech terms people say in English (e.g., bug, API, prompt, PR) rather than stiff literal translations.',
        translateCodeComments: false,
        preserveInlineCode: true,
        builtIn: true,
    },
];

const BUILT_IN_IDS = new Set(BUILT_IN_ROLES.map(role => role.id));

export function allRoles(customRoles: readonly TranslationRole[]): TranslationRole[] {
    const roles: TranslationRole[] = [...BUILT_IN_ROLES];
    const seen = new Set(BUILT_IN_IDS);
    for (const role of customRoles) {
        if (seen.has(role.id))
            continue;
        seen.add(role.id);
        roles.push(role.builtIn ? { ...role, builtIn: false } : role);
    }
    return roles;
}

export function resolveRole(settings: { activeRole?: string; customRoles?: readonly TranslationRole[] }): TranslationRole {
    const roles = allRoles(settings.customRoles ?? []);
    return roles.find(role => role.id === settings.activeRole) ?? GENERAL_ROLE;
}

export function composeRolePrompt(basePrompt: string, role: TranslationRole): string {
    const sections: string[] = [];
    const base = basePrompt.trim();
    if (base)
        sections.push(base);
    const instruction = role.prompt.trim();
    if (instruction)
        sections.push(instruction);
    if (role.preserveInlineCode)
        sections.push('Preserve backticked inline code spans (`...`) verbatim in place without translating, altering, or removing the backticks.');
    return sections.join('\n\n');
}

export function createCustomRoleId(name: string, existingIds: Iterable<string>): string {
    const used = new Set(existingIds);
    const rawSlug = name
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^[-_]+|[-_]+$/g, '');
    const slug = rawSlug.startsWith('custom-') ? rawSlug.slice('custom-'.length).replace(/^[-_]+/, '') : rawSlug;
    const base = `custom-${slug || 'role'}`.slice(0, 54).replace(/[-_]+$/g, '');
    if (!used.has(base))
        return base;
    for (let index = 2; ; index++) {
        const suffix = `-${index}`;
        const candidate = base.slice(0, 64 - suffix.length) + suffix;
        if (!used.has(candidate))
            return candidate;
    }
}
