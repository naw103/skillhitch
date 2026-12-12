import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { assess, fill, variables } from './clarity.mjs';
import { connect } from './connect.mjs';
import { find } from './import.mjs';
import { destination, install, placeFor, plain, summary } from './install.mjs';
import { HostedLibrary, open, sharedSkill } from './library.mjs';
import { serve } from './mcp.mjs';
import { revoke, signIn } from './sign-in.mjs';
import { address, credentials, forget, HOSTED, keep } from './settings.mjs';
import { run } from './system.mjs';
import { changes, forgetSkill, installed, isEdited, isNewer, remember } from './update.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `skillhitch ${version}
Keep the prompts and skills you reuse, and use them anywhere.

  skillhitch list [words]              List your prompts, or search them
  skillhitch show <name>               Print a prompt as it was saved
  skillhitch run <name> [options]      Fill in a prompt and print it
      --var name=value                 Give a variable its value (repeatable)
      --in claude|codex                Start Claude Code or Codex with it
  skillhitch save <file>               Save a prompt from a file (- reads what you pipe in)
      --title, --collection, --tag     Details to save with it
      --over <name>                    Replace an existing prompt's text
  skillhitch check <file|name>         Score a prompt's clarity and say what's missing
      --min 75                         Fail below this score, for use in CI
  skillhitch delete <name>             Delete a prompt
  skillhitch import                    Bring in your commands and prompts from Claude Code and Codex
      --skills                         Include your skills, with their files (needs an account)

  skillhitch install <skill>           Add a skill to Claude Code or Codex. @author/name installs a shared one
      --to claude-code|codex           Where it goes (Claude Code unless you say)
      --project                        Only for the project you're in
  skillhitch update [skill]            Show what changed in the skills you installed, then update them

  skillhitch connect claude-code       Add your library to Claude Code
  skillhitch connect codex             Add your library to Codex
  skillhitch mcp                       Serve your library to any MCP client

  skillhitch login                     Use the library in your SkillHitch account
  skillhitch logout                    Go back to the files on this computer
  skillhitch whoami                    Show which library is in use

Without an account, prompts are Markdown files in ~/.skillhitch/prompts.
Piped input fills the prompt's last empty variable:  git diff | skillhitch run commit-message
`;

const OPTIONS = {
    var: { type: 'string', multiple: true, default: [] },
    in: { type: 'string' },
    title: { type: 'string' },
    collection: { type: 'string' },
    tag: { type: 'string', multiple: true },
    to: { type: 'string' },
    over: { type: 'string' },
    project: { type: 'boolean' },
    min: { type: 'string' },
    url: { type: 'string' },
    skills: { type: 'boolean' },
    yes: { type: 'boolean', short: 'y' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
};

const COMMANDS = { list, search: list, show, run: runPrompt, save, check, delete: remove, import: bringIn, install: installSkill, update, connect: connectTool, mcp, login, logout, whoami };

export async function main(args) {
    const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
    const [command, ...rest] = positionals;

    if (values.version) return console.log(version);
    if (values.help || !command) return console.log(HELP);
    if (!Object.hasOwn(COMMANDS, command)) throw new Error(`There’s no “${command}” command. See skillhitch --help.`);

    await COMMANDS[command](rest, values);
}

async function list(words, { json }) {
    const prompts = await open().all(words.join(' '));

    if (json) return console.log(JSON.stringify(prompts, null, 2));
    if (!prompts.length) return console.log(words.length ? 'No prompts match.' : 'No prompts yet. Save one with skillhitch save, or try skillhitch import.');

    const widest = Math.min(40, Math.max(...prompts.map((prompt) => prompt.slug.length)));

    for (const prompt of prompts) {
        console.log(`${prompt.slug.padEnd(widest)}  ${String(prompt.score).padStart(3)}  ${prompt.title}${prompt.kind === 'skill' ? ' (skill)' : ''}`);
    }
}

async function show([name], { json }) {
    const prompt = await named(open(), name);

    console.log(json ? JSON.stringify(prompt, null, 2) : prompt.body);
}

async function runPrompt([name], { var: given, in: tool }) {
    const programs = { claude: 'claude', 'claude-code': 'claude', codex: 'codex' };

    if (tool && !Object.hasOwn(programs, tool)) throw new Error('Use --in claude or --in codex.');

    const library = open();
    const prompt = await named(library, name);
    const values = {};

    if (prompt.kind === 'skill') throw new Error(`${prompt.slug} is a skill. Add it to your tools with: skillhitch install ${name}`);

    for (const pair of given) {
        const split = pair.indexOf('=');

        if (split < 1) throw new Error(`Write --var as name=value, not “${pair}”.`);

        values[pair.slice(0, split)] = pair.slice(split + 1);
    }

    const piped = process.stdin.isTTY ? '' : await readInput();
    const empty = () => variables(prompt.body).filter((variable) => !values[variable]);

    if (piped.trim() && empty().length) values[empty().at(-1)] = piped.trim();
    if (empty().length && process.stdin.isTTY) {
        const ask = createInterface({ input: process.stdin, output: process.stderr });

        for (const variable of empty()) {
            const hint = prompt.hints[variable];

            values[variable] = (await ask.question(`${variable}${hint ? ` (such as ${hint})` : ''}: `)).trim();
            if (!values[variable]) break;
        }
        ask.close();
    }
    if (empty().length) throw new Error(`Give a value for: ${empty().join(', ')}. For example: --var ${empty()[0]}=…`);

    const filled = fill(prompt.body, values);

    // Counting a run must never get in the way of the prompt itself.
    await library.ran(prompt).catch((error) => console.error(`(This run wasn’t counted: ${error.message})`));

    if (!tool) return console.log(filled);

    process.exitCode = await run(programs[tool], ['--', filled]);
}

async function save([file], { title, collection, tag, over }) {
    const body = file === '-' || (!file && !process.stdin.isTTY) ? await readInput() : file ? readFileSync(file, 'utf8') : null;

    if (!body?.trim()) throw new Error('Pass a file with the prompt in it, or pipe the text in.');
    if (!title && !over) throw new Error('Give it a title: --title "Security code review"');

    const prompt = await open().save({ slug: over, title, body: body.trim(), collection, tags: tag });

    console.log(`${over ? 'Updated' : 'Saved'} ${prompt.slug}. Clarity ${prompt.score}.`);
}

async function check([target], { min, json }) {
    let body;

    if (target === '-' || (!target && !process.stdin.isTTY)) body = await readInput();
    else if (!target) throw new Error('Pass a file or the name of a saved prompt.');
    else {
        try {
            body = readFileSync(target, 'utf8');
        } catch {
            body = (await named(open(), target)).body;
        }
    }

    const found = assess(body);
    const marks = { ok: '✓', warn: '!', bad: '×' };

    if (json) console.log(JSON.stringify(found, null, 2));
    else {
        console.log(`Clarity ${found.score}\n`);
        for (const { level, label, note } of found.checks) console.log(`  ${marks[level]} ${label}${label.endsWith('?') ? '' : '.'} ${note}`);
        if (found.rewrite) console.log(`\nSuggested rewrite (clarity ${found.rewrite_score}):\n\n${found.rewrite.replaceAll(/^/gm, '  ')}`);
    }
    if (min !== undefined && !(found.score >= Number(min))) process.exitCode = 1;
}

async function remove([name], { yes }) {
    const library = open();
    const prompt = await named(library, name);

    if (!yes && !(await confirm(`Delete “${prompt.title}” from ${library.place}?`))) return console.log('Kept it.');

    await library.remove(prompt.slug);
    console.log(`Deleted ${prompt.slug}.`);
}

async function bringIn(_, { yes, skills }) {
    const everything = find();
    const found = everything.filter((prompt) => skills || prompt.kind !== 'skill');
    const left = everything.length - found.length;

    if (left) console.log(`Leaving out ${left} installed ${left === 1 ? 'skill' : 'skills'}. Add --skills to include ${left === 1 ? 'it' : 'them'}.`);
    if (!found.length) return console.log('Found no commands or prompts from Claude Code or Codex on this computer.');

    for (const source of new Set(found.map((prompt) => prompt.source))) {
        const prompts = found.filter((prompt) => prompt.source === source);

        console.log(`\n${source} (${prompts.length})`);
        for (const { title, files, left: without } of prompts) {
            const notes = [files?.length && `${files.length} ${files.length === 1 ? 'file' : 'files'}`, without && `${without} left out: too big, or not text`];

            console.log(`  ${title}${notes.some(Boolean) ? ` (${notes.filter(Boolean).join(', ')})` : ''}`);
        }
    }

    if (!credentials() && process.stdin.isTTY && !yes && (await confirm('\nSign in to import them to your SkillHitch account? (No keeps them on this computer)'))) {
        await login([], {});
    }

    const library = open();

    if (skills && !(library instanceof HostedLibrary)) throw new Error('Skills need an account to keep them in. Run skillhitch login first, or leave out --skills.');

    if (!yes && !(await confirm(`\nImport ${found.length} to ${library.place}?`))) return console.log('Nothing was imported.');

    const { added, skipped, failed = [] } = await library.add(found.map(({ title, body, kind, files }) => ({ title, body, kind, files })));

    console.log(`Imported ${added}.${skipped ? ` ${skipped} were already there.` : ''}`);
    for (const { title, reason } of failed) console.log(`Left out ${title}: ${reason}`);
}

async function installSkill([name], { to = 'claude-code', project, yes }) {
    const place = placeFor(to);
    const url = credentials()?.url ?? address(process.env.SKILLHITCH_URL || HOSTED);
    const shared = sharedName(name);
    const found = shared ? await sharedSkill(url, ...shared) : await named(open(), name);

    if (!found) throw new Error(`Nothing is shared as “${name}”.`);
    if (!found.skill) throw new Error(`“${plain(found.title)}” is a prompt, not a skill. Use it with: skillhitch run ${name}`);

    const folder = destination(to, found.skill.slug, { project });

    console.log(`${summary(found.skill, folder)}\n`);
    if (!yes && !(await confirm(`Install it for ${place.name}?`))) return console.log('Nothing was installed.');

    const replaced = install(found.skill, folder);

    remember(folder, { name: shared ? `@${shared.join('/')}` : found.slug, url, skill: found.skill });
    console.log(`Installed ${found.skill.slug}. ${place.use(found.skill.slug)}`);
    if (replaced) console.log(`The one it replaced is in ${replaced}`);
}

async function update([name], { yes }) {
    const all = Object.entries(installed());
    const wanted = name ? all.filter(([folder, kept]) => kept.name === name.toLowerCase() || folder.split(/[\\/]/).at(-1) === name.toLowerCase()) : all;
    let current = 0;

    if (name && !wanted.length) throw new Error(`“${plain(name)}” wasn’t installed with skillhitch install, so there’s nothing to compare it with.`);
    if (!wanted.length) return console.log('No skills to update yet. Skills you add with skillhitch install show up here.');

    for (const [folder, kept] of wanted) {
        if (!existsSync(folder)) {
            forgetSkill(folder);
            console.log(`${kept.name} is no longer in ${folder}, so it was taken off the list.\n`);
            continue;
        }

        let found;

        try {
            found = await latest(kept);
        } catch (error) {
            // One that can't be checked shouldn't stop the rest.
            console.error(`Couldn’t check ${kept.name}: ${error.message}\n`);
            process.exitCode = 1;
            continue;
        }

        if (!found?.skill) {
            console.log(`${kept.name} is no longer there to update from. Yours stays as it is, in ${folder}\n`);
            continue;
        }
        if (!isNewer(found.skill, kept)) {
            current += 1;
            continue;
        }

        console.log(`${kept.name} has a new version. In ${folder}:\n`);
        console.log(changes(found.skill, folder, kept));
        if (isEdited(folder, kept)) console.log('You’ve changed this skill yourself. Your copy will be moved aside, not deleted.\n');
        if (!yes && !(await confirm(`Update ${kept.name}?`))) {
            console.log('Left as it was.\n');
            continue;
        }

        const replaced = install(found.skill, folder);

        remember(folder, { ...kept, skill: found.skill });
        console.log(`Updated ${kept.name}. The version before is in ${replaced}\n`);
    }

    if (current) console.log(`${current} ${current === 1 ? 'skill is' : 'skills are'} up to date.`);
}

/** The newest version of an installed skill, from the place it came from. */
async function latest({ name, url }) {
    const shared = sharedName(name);

    if (shared) return sharedSkill(url, ...shared);

    // It's in someone's own library, so only their sign-in there can read it.
    if (credentials()?.url !== url) throw new Error(`Sign in to ${url} with skillhitch login first.`);

    return open().get(name);
}

function sharedName(name) {
    return /^@([a-z0-9-]+)\/([a-z0-9-]+)$/i.exec(name ?? '')?.slice(1).map((part) => part.toLowerCase()) ?? null;
}

async function connectTool([tool]) {
    console.log(await connect(tool));
}

async function mcp() {
    await serve(open(), version);
}

async function login(_, { url = process.env.SKILLHITCH_URL || HOSTED }) {
    const signedIn = await signIn(address(url), {
        onAddress: (page) => console.log(`Opening your browser to sign in. If it doesn’t open, go to:\n\n  ${page}\n`),
    });

    keep(signedIn);

    const { username, prompts } = await new HostedLibrary(signedIn).me();

    console.log(`Signed in as @${username}. ${prompts} ${prompts === 1 ? 'prompt' : 'prompts'} in your library.`);
}

async function logout() {
    const signedIn = credentials();

    if (signedIn?.refresh) await revoke(signedIn).catch(() => {});
    forget();
    console.log('Signed out. SkillHitch now uses the files on this computer.');
}

async function whoami() {
    const library = open();

    if (!(library instanceof HostedLibrary)) return console.log(`Not signed in. Using ${library.place}`);

    console.log(`@${(await library.me()).username} at ${library.place}`);
}

async function named(library, name) {
    if (!name) throw new Error('Say which prompt. skillhitch list shows them all.');

    const prompt = await library.get(name);

    if (!prompt) throw new Error(`No prompt is called “${name}”. skillhitch list shows them all.`);

    return prompt;
}

async function confirm(question) {
    if (!process.stdin.isTTY) throw new Error('Add --yes to do this without being asked.');

    const ask = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await ask.question(`${question} [y/N] `);

    ask.close();

    return /^y(es)?$/i.test(answer.trim());
}

async function readInput() {
    let text = '';

    process.stdin.setEncoding('utf8');
    for await (const part of process.stdin) text += part;

    return text;
}
