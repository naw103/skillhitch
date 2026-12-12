import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { home } from './settings.mjs';

const PLACES = {
    'claude-code': { name: 'Claude Code', folder: ['.claude', 'skills'], use: (slug) => `Type /${slug} in Claude Code, or ask for what it does.` },
    codex: { name: 'Codex', folder: ['.agents', 'skills'], use: (slug) => `Mention $${slug} in Codex, or ask for what it does.` },
};

const SAFE_PART = /^[A-Za-z0-9_][A-Za-z0-9 ._+@()-]*$/;

export function placeFor(tool) {
    const id = tool === 'claude' ? 'claude-code' : tool;

    if (!Object.hasOwn(PLACES, id)) throw new Error('Use --to claude-code or --to codex.');

    return PLACES[id];
}

/** The folder a skill goes in: for every project, or only the one you're in. */
export function destination(tool, slug, { project = false } = {}) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 64) throw new Error(`“${plain(slug)}” can’t be used as a skill name.`);

    return join(project ? process.cwd() : homedir(), ...placeFor(tool).folder, slug);
}

/**
 * Check a skill before any of it touches the disk. The service checks the same things, but these files came over the
 * network and were written by someone else, so nothing here relies on that.
 */
export function checkFiles(files) {
    const seen = new Set(['skill.md']);

    for (const { path, contents } of files) {
        const parts = String(path).split('/');
        const safe = parts.length <= 6 && parts.every((part) => SAFE_PART.test(part) && !/[. ]$/.test(part));

        if (!safe || typeof contents !== 'string') throw new Error(`This skill has a file that can’t be installed safely: “${plain(path)}”.`);
        if (seen.has(path.toLowerCase())) throw new Error(`This skill has two files called “${plain(path)}”.`);

        seen.add(path.toLowerCase());
    }

    return files;
}

/** What a person sees before they agree. */
export function summary(skill, folder) {
    const lines = [plain(skill.title), plain(skill.description ?? 'It has no description.'), ''];

    if (skill.author) lines.push(`By @${plain(skill.author)}. SkillHitch doesn’t check shared skills, so read it first: ${skill.page}`, '');

    lines.push('Files:', '  SKILL.md', ...skill.files.map(({ path }) => `  ${plain(path)}`));

    if (skill.cautions.length) {
        lines.push('', 'Know before you install:');
        for (const { label, detail } of skill.cautions) lines.push(`  ! ${plain(label)}: ${plain(detail)}`);
    }

    lines.push('', `It goes in ${folder}`);
    if (existsSync(folder)) lines.push('A skill is already there. It will be moved aside, not deleted.');

    return lines.join('\n');
}

/** Put the skill in place, all at once. Gives back where the one it replaced went, if there was one. */
export function install(skill, folder) {
    checkFiles(skill.files);
    mkdirSync(dirname(folder), { recursive: true });

    const staging = mkdtempSync(join(dirname(folder), '.skillhitch-'));

    try {
        write(staging, 'SKILL.md', skill.source);
        for (const { path, contents } of skill.files) write(staging, path, contents);

        const replaced = moveAside(folder, skill.slug);

        try {
            renameSync(staging, folder);
        } catch (error) {
            if (replaced) move(replaced, folder);
            throw error;
        }
        chmodSync(folder, 0o755);

        return replaced;
    } catch (error) {
        rmSync(staging, { recursive: true, force: true });
        throw error;
    }
}

function write(root, path, contents) {
    const target = join(root, ...path.split('/'));
    const text = finished(contents);

    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, { mode: text.startsWith('#!') ? 0o755 : 0o644, flag: 'wx' });
}

/** Text files end with a line break, which the service trims off. */
export function finished(contents) {
    return contents && !contents.endsWith('\n') ? `${contents}\n` : contents;
}

function moveAside(folder, slug) {
    if (!lstatSync(folder, { throwIfNoEntry: false })) return null;

    mkdirSync(join(home(), 'replaced'), { recursive: true });

    // A folder of its own, so two in the same moment can't land on each other.
    const kept = join(mkdtempSync(join(home(), 'replaced', `${slug}-`)), slug);

    move(folder, kept);

    return kept;
}

/** Move a folder or link, even to another disk, where a rename isn't possible. A link moves as a link. */
function move(from, to) {
    try {
        renameSync(from, to);
    } catch (error) {
        if (error.code !== 'EXDEV') throw error;

        cpSync(from, to, { recursive: true, verbatimSymlinks: true });
        rmSync(from, { recursive: true, force: true });
    }
}

/** Text someone else wrote, without the control characters that could rewrite what a terminal shows. */
export function plain(text) {
    return String(text)
        .replaceAll(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ')
        .trim();
}
