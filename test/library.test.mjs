import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { format, fromToolFile, parse, slugify } from '../lib/files.mjs';
import { find, sources } from '../lib/import.mjs';
import { LocalLibrary } from '../lib/library.mjs';
import { handle } from '../lib/mcp.mjs';
import { address } from '../lib/settings.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'skillhitch-'));
const library = () => new LocalLibrary(join(folder(), 'prompts'));

test('a prompt is saved, changed, found and deleted', async () => {
    const prompts = library();

    assert.deepEqual(await prompts.all(), []);

    const saved = await prompts.save({ title: 'Say: "hi", twice', body: 'Say {{word}}', tags: ['fun'], collection: 'Play' });

    assert.equal(saved.slug, 'say-hi-twice');
    assert.equal(saved.title, 'Say: "hi", twice');
    assert.deepEqual(saved.tags, ['fun']);

    const changed = await prompts.save({ slug: 'say-hi-twice', body: 'Shout {{word}}' });

    assert.equal(changed.body, 'Shout {{word}}');
    assert.equal(changed.collection, 'Play');
    assert.equal((await prompts.save({ title: 'Say hi twice', body: 'x' })).slug, 'say-hi-twice-2');
    assert.deepEqual((await prompts.all('shout')).map((prompt) => prompt.slug), ['say-hi-twice']);
    assert.equal(await prompts.remove('say-hi-twice'), true);
    assert.equal(await prompts.get('say-hi-twice'), null);
    await assert.rejects(prompts.save({ slug: 'gone', body: 'x' }), /No prompt is called/);
});

test('a name can never reach a file outside the library', async () => {
    const root = folder();
    const prompts = new LocalLibrary(join(root, 'prompts'));

    writeFileSync(join(root, 'secret.md'), 'secret');
    await prompts.save({ title: 'One', body: 'x' });

    for (const name of ['../secret', '..%2fsecret', '/etc/passwd', '..\\secret']) assert.equal(await prompts.get(name), null, name);
    assert.deepEqual(readdirSync(root).sort(), ['prompts', 'secret.md']);
});

test('the most used prompts come first', async () => {
    const prompts = library();

    await prompts.save({ title: 'A', body: 'x' });
    await prompts.ran(await prompts.save({ title: 'B', body: 'y' }));
    assert.deepEqual((await prompts.all()).map((prompt) => [prompt.slug, prompt.runs]), [['b', 1], ['a', 0]]);
});

test('frontmatter survives a round trip', () => {
    const body = '---\nnot frontmatter: just text\n---\nand more';
    const { details, body: read } = parse(format({ title: 'A: b # c', tags: ['x', 'y'], body }));

    assert.deepEqual(details, { title: 'A: b # c', tags: ['x', 'y'] });
    assert.equal(read, body);
    assert.equal(slugify('  Ünïcode & more!! '), 'n-code-more');
    assert.equal(slugify('!!!'), 'prompt');
});

test('commands and prompts are found, and skills are marked', () => {
    const home = folder();

    mkdirSync(join(home, '.claude/commands/git'), { recursive: true });
    mkdirSync(join(home, '.claude/skills/deploy-check'), { recursive: true });
    mkdirSync(join(home, '.codex/prompts'), { recursive: true });
    writeFileSync(join(home, '.claude/commands/git/fix-issue.md'), '---\ndescription: Fix\n---\nFix issue $ARGUMENTS');
    writeFileSync(join(home, '.claude/skills/deploy-check/SKILL.md'), '---\nname: deploy-check\n---\nCheck it');
    writeFileSync(join(home, '.claude/skills/deploy-check/notes.md'), 'Not a skill');
    writeFileSync(join(home, '.codex/prompts/empty.md'), '  ');
    writeFileSync(join(home, '.codex/prompts/plan.md'), 'Plan it');

    assert.deepEqual(
        find(sources(home)).map(({ title, body, kind }) => [title, body, kind]),
        [
            ['Fix issue', 'Fix issue {{arguments}}', undefined],
            ['Deploy check', '---\nname: deploy-check\n---\nCheck it', 'skill'],
            ['Plan', 'Plan it', undefined],
        ],
    );
    assert.equal(fromToolFile('a/b.md', ''), null);
});

test('importing twice adds nothing new', async () => {
    const prompts = library();
    const found = [{ title: 'One', body: 'x' }, { title: 'Same text', body: 'x' }];

    assert.deepEqual(await prompts.add(found), { added: 1, skipped: 1 });
    assert.deepEqual(await prompts.add(found), { added: 0, skipped: 2 });
});

test('a sign-in is never sent over plain http to another computer', () => {
    assert.equal(address('https://skillhitch.example/'), 'https://skillhitch.example');
    assert.equal(address('http://localhost:8000'), 'http://localhost:8000');
    assert.throws(() => address('http://skillhitch.example'));
});

test('an MCP client can list, fill, save and check prompts', async () => {
    const prompts = library();
    const send = async (method, params) => (await handle(prompts, '0.0.0', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })));
    const call = async (name, given) => (await send('tools/call', { name, arguments: given })).result;

    assert.equal((await send('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
    assert.equal(await handle(prompts, '0.0.0', JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })), null);
    assert.equal((await handle(prompts, '0.0.0', '{')).error.code, -32700);
    assert.equal((await send('nope')).error.code, -32601);

    assert.match((await call('save_prompt', { title: 'Commit message', text: 'Describe {{diff}}' })).content[0].text, /^Saved “Commit message” as commit-message/);
    assert.equal((await send('prompts/list')).result.prompts[0].arguments[0].name, 'diff');
    assert.match((await call('get_prompt', { name: 'commit-message' })).content[0].text, /Still needs a value for:\n- diff/);
    assert.equal((await call('get_prompt', { name: 'Commit message', variables: { diff: 'it' } })).content[0].text, 'Describe it');
    assert.equal((await prompts.get('commit-message')).runs, 1);
    assert.equal((await call('get_prompt', { name: 'nope' })).isError, true);
    assert.ok(JSON.parse((await call('check_prompt', { name: 'commit-message' })).content[0].text).score > 0);
});

test('newer MCP clients can discover without initializing', async () => {
    const meta = (version) => ({ _meta: { 'io.modelcontextprotocol/protocolVersion': version } });
    const send = (params) => handle(library(), '0.0.0', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params }));

    assert.equal((await send(meta('2026-07-28'))).result.resultType, 'complete');
    assert.equal((await send(meta('1999-01-01'))).error.code, -32022);
});
