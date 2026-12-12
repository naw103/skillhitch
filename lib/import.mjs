import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fromToolFile } from './files.mjs';

const LARGEST = 80_000;
const LARGEST_FILE = 200_000;
const LARGEST_SKILL = 1_000_000;
const MOST_FILES = 40;

/** Where Claude Code and Codex keep a person's own commands, skills and prompts. */
export function sources(home = homedir()) {
    return [
        { name: 'Claude Code commands', folder: join(home, '.claude', 'commands') },
        { name: 'Claude Code skills', folder: join(home, '.claude', 'skills'), only: 'SKILL.md' },
        { name: 'Codex prompts', folder: join(home, '.codex', 'prompts') },
        { name: 'Codex skills', folder: join(home, '.agents', 'skills'), only: 'SKILL.md' },
    ];
}

export function find(places = sources()) {
    const found = [];

    for (const { name, folder, only } of places) {
        for (const path of files(folder)) {
            if (only ? !path.endsWith(only) : !path.endsWith('.md')) continue;
            if (statSync(path).size > LARGEST) continue;

            const text = readFileSync(path, 'utf8');
            const prompt = fromToolFile(path, text);

            if (!prompt || prompt.body.length > (only ? 60_000 : 20_000)) continue;

            found.push(
                only
                    ? { title: prompt.title, body: text, kind: 'skill', source: name, ...companions(dirname(path)) }
                    : { ...prompt, source: name },
            );
        }
    }

    return found;
}

/** The files beside a SKILL.md that can come with it. Hidden files stay here, since that's where keys tend to be. */
function companions(folder) {
    const kept = [];
    let left = 0;
    let total = 0;

    for (const path of files(folder)) {
        const name = relative(folder, path).split(sep).join('/');

        if (name === 'SKILL.md') continue;

        const contents = statSync(path).size <= LARGEST_FILE ? readFileSync(path, 'utf8') : null;

        // A nul or the replacement character means it wasn't text.
        if (contents === null || /[\0\ufffd]/.test(contents) || kept.length === MOST_FILES || total + contents.length > LARGEST_SKILL) {
            left += 1;
            continue;
        }

        total += contents.length;
        kept.push({ path: name, contents });
    }

    return { files: kept, left };
}

function files(folder, depth = 0) {
    if (!existsSync(folder) || depth > 4) return [];

    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const path = join(folder, entry.name);

        if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];

        return entry.isDirectory() ? files(path, depth + 1) : entry.isFile() ? [path] : [];
    });
}
