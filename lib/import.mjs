import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { fromToolFile } from './files.mjs';

const LARGEST = 80_000;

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

            const prompt = fromToolFile(path, readFileSync(path, 'utf8'));

            // The service takes 20,000 characters, and a skill that long is a manual rather than a prompt.
            if (!prompt || prompt.body.length > 20_000) continue;

            found.push({ ...prompt, source: name, skill: Boolean(only), path: relative(folder, path) });
        }
    }

    return found;
}

function files(folder, depth = 0) {
    if (!existsSync(folder) || depth > 4) return [];

    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const path = join(folder, entry.name);

        if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];

        return entry.isDirectory() ? files(path, depth + 1) : entry.isFile() ? [path] : [];
    });
}
