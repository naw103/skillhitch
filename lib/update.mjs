import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { finished, plain } from './install.mjs';
import { home } from './settings.mjs';

const CONTEXT = 2;
const MOST_LINES = 200;
// Files that appear by themselves, so finding one doesn't mean the person changed the skill.
const LITTER = new Set(['.DS_Store', 'Thumbs.db', '__pycache__']);

const record = () => join(home(), 'installed.json');

/** The skills this command installed, by folder. */
export function installed() {
    try {
        return JSON.parse(readFileSync(record(), 'utf8'));
    } catch {
        return {};
    }
}

/** Remember where a skill came from and what it looked like, so a later version can be compared with it. */
export function remember(folder, { name, url, skill }) {
    write({ ...installed(), [folder]: { name, url, cautions: skill.cautions, files: prints(skill) } });
}

export function forgetSkill(folder) {
    const { [folder]: _, ...rest } = installed();

    write(rest);
}

function write(skills) {
    mkdirSync(dirname(record()), { recursive: true, mode: 0o700 });
    // Write beside it and move, so stopping halfway can't lose the list.
    writeFileSync(`${record()}.tmp`, `${JSON.stringify(skills, null, 4)}\n`, { mode: 0o600 });
    renameSync(`${record()}.tmp`, record());
}

/** Every file of a skill as it would be on disk. */
function contentsOf(skill) {
    return Object.fromEntries([['SKILL.md', finished(skill.source)], ...skill.files.map(({ path, contents }) => [path, finished(contents)])]);
}

function prints(skill) {
    return Object.fromEntries(Object.entries(contentsOf(skill)).map(([path, text]) => [path, print(text)]));
}

const print = (contents) => createHash('sha256').update(contents).digest('hex');

/** Whether the author has changed the skill since it was installed. */
export function isNewer(skill, kept) {
    return !same(prints(skill), kept.files);
}

/** Whether the person has changed it themselves since then. */
export function isEdited(folder, kept) {
    if (lstatSync(folder).isSymbolicLink()) return true;

    return !same(Object.fromEntries(filesIn(folder).map((path) => [path, print(readFileSync(join(folder, ...path.split('/'))))])), kept.files);
}

function same(a, b) {
    const paths = Object.keys(a);

    return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path]);
}

function filesIn(root, folder = root) {
    return readdirSync(folder, { withFileTypes: true })
        .filter(({ name }) => !LITTER.has(name))
        .flatMap((entry) => {
            const path = join(folder, entry.name);

            return entry.isDirectory() ? filesIn(root, path) : entry.isFile() ? [relative(root, path).split(sep).join('/')] : [];
        });
}

/** What would change on this computer, and anything in the new version that can act by itself and couldn't before. */
export function changes(skill, folder, kept) {
    const after = contentsOf(skill);
    const paths = new Set([...Object.keys(after), ...Object.keys(kept.files)]);
    const lines = [];

    for (const path of paths) {
        const file = join(folder, ...path.split('/'));
        const before = existsSync(file) ? readFileSync(file, 'utf8') : null;

        if (before === (after[path] ?? null)) continue;

        lines.push(`${after[path] === undefined ? 'Removed' : before === null ? 'New' : 'Changed'}: ${plain(path)}`);
        if (after[path] !== undefined) lines.push(...difference(before ?? '', after[path]).map((line) => `  ${line}`));
        lines.push('');
    }

    const known = new Set(kept.cautions.map(({ label, detail }) => `${label}\n${detail}`));
    const added = skill.cautions.filter(({ label, detail }) => !known.has(`${label}\n${detail}`));

    if (added.length) lines.push('New in this version:', ...added.map(({ label, detail }) => `  ! ${plain(label)}: ${plain(detail)}`), '');

    return lines.join('\n');
}

/** A line-by-line comparison, with a little of what's around each change. */
export function difference(before, after) {
    const [a, b] = [split(before), split(after)];
    let start = 0;
    let end = 0;

    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;

    const steps = [...a.slice(0, start).map((line) => [' ', line]), ...compare(a.slice(start, a.length - end), b.slice(start, b.length - end)), ...a.slice(a.length - end).map((line) => [' ', line])];
    const near = steps.map((_, at) => steps.slice(Math.max(0, at - CONTEXT), at + CONTEXT + 1).some(([mark]) => mark !== ' '));
    const shown = [];

    steps.forEach(([mark, line], at) => {
        if (near[at]) shown.push(`${mark} ${visible(line)}`.trimEnd());
        else if (near[at - 1]) shown.push('…');
    });
    if (shown.at(-1) === '…') shown.pop();

    return shown.length > MOST_LINES ? [...shown.slice(0, MOST_LINES), `… and ${shown.length - MOST_LINES} more lines`] : shown;
}

const split = (text) => (text ? text.replace(/\n$/, '').split('\n') : []);

function compare(a, b) {
    // Finding the shortest difference takes time and memory for every pair of lines, so a huge rewrite is shown whole.
    if (a.length * b.length > 4_000_000) return [...a.map((line) => ['-', line]), ...b.map((line) => ['+', line])];

    const width = b.length + 1;
    const common = new Uint32Array((a.length + 1) * width);

    for (let i = a.length - 1; i >= 0; i -= 1) {
        for (let j = b.length - 1; j >= 0; j -= 1) {
            common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
        }
    }

    const steps = [];
    let [i, j] = [0, 0];

    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) {
            steps.push([' ', a[i]]);
            i += 1;
            j += 1;
        } else if (j >= b.length || (i < a.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) {
            steps.push(['-', a[i]]);
            i += 1;
        } else {
            steps.push(['+', b[j]]);
            j += 1;
        }
    }

    return steps;
}

/** A line as it is, with its indentation, but with hidden characters shown instead of acting on the terminal. */
function visible(line) {
    return line.replaceAll('\t', '    ').replaceAll(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, (character) => `<${character.codePointAt(0).toString(16)}>`);
}
