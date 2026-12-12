/** Prompts as Markdown files: frontmatter for the details, the body for the prompt. */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function slugify(text) {
    const slug = text
        .toLowerCase()
        .replaceAll(/[^a-z0-9]+/g, '-')
        .replace(/^-+/, '')
        .slice(0, 100)
        .replace(/-+$/, '');

    return slug || 'prompt';
}

/** Reads the flat `key: value` and `[a, b]` frontmatter this tool writes, and the same subset of other people's. */
export function parse(text) {
    const match = FRONTMATTER.exec(text);
    const details = {};

    for (const line of match ? match[1].split(/\r?\n/) : []) {
        const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);

        if (!pair) continue;

        const value = pair[2].trim();

        details[pair[1].toLowerCase()] = /^\[.*\]$/.test(value)
            ? value.slice(1, -1).split(',').map(unquote).filter(Boolean)
            : unquote(value);
    }

    return { details, body: (match ? text.slice(match[0].length) : text).trim() };
}

export function format({ title, collection, tags, body }) {
    const lines = [`title: ${quote(title)}`];

    if (collection) lines.push(`collection: ${quote(collection)}`);
    if (tags?.length) lines.push(`tags: [${tags.join(', ')}]`);

    return `---\n${lines.join('\n')}\n---\n\n${body.trim()}\n`;
}

/** A prompt from another tool's command, skill or prompt file. `$ARGUMENTS` becomes a variable. */
export function fromToolFile(path, text) {
    const parts = path.split(/[\\/]/).filter(Boolean);
    const file = parts.at(-1) ?? '';
    const { details, body } = parse(text);

    if (!body) return null;

    const stem = file.toUpperCase() === 'SKILL.MD' ? (parts.at(-2) ?? 'Skill') : file.replace(/\.\w+$/, '');
    const name = String(details.title ?? details.name ?? stem).replaceAll(/[-_]+/g, ' ').trim();

    return {
        title: (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 120),
        body: body.replaceAll(/\$ARGUMENTS\b/g, '{{arguments}}'),
    };
}

function quote(value) {
    const clean = String(value).replaceAll(/[\r\n]+/g, ' ');

    return /^[\w][\w .,&+/()-]*$/.test(clean) ? clean : JSON.stringify(clean);
}

function unquote(value) {
    const clean = value.trim();

    if (/^".*"$/.test(clean)) {
        try {
            return JSON.parse(clean);
        } catch {
            return clean.slice(1, -1);
        }
    }

    return clean.replace(/^'(.*)'$/, '$1');
}
