import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { difference } from '../lib/update.mjs';

const bin = fileURLToPath(new URL('../bin/skillhitch.mjs', import.meta.url));
let shared;
const server = createServer((request, response) => {
    if (!shared || request.url !== '/api/v1/public/mara/tidy') return response.writeHead(shared === undefined ? 500 : 404).end('{}');

    response.end(JSON.stringify({ kind: 'skill', slug: 'tidy', title: 'Tidy', author: 'mara', description: 'Tidies', body: '', tags: [], score: 80, skill: shared }));
});

await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
test.after(() => server.close());

const version = (body, files = [], cautions = []) => ({ source: `---\nname: tidy\n---\n\n${body}\n`, files, cautions });

function computer() {
    const folder = mkdtempSync(join(tmpdir(), 'skillhitch-'));
    const env = { ...process.env, HOME: folder, USERPROFILE: folder, SKILLHITCH_HOME: join(folder, 'kept'), SKILLHITCH_URL: `http://127.0.0.1:${server.address().port}` };

    delete env.SKILLHITCH_TOKEN;

    return {
        skill: join(folder, '.claude', 'skills', 'tidy'),
        kept: join(folder, 'kept'),
        run: (...args) => new Promise((done) => execFile(process.execPath, [bin, ...args], { env }, (error, out, problem) => done({ code: error?.code ?? 0, out, problem }))),
    };
}

test('an update shows what changed, waits for a yes, and keeps the version before', async () => {
    const { run, skill, kept } = computer();

    shared = version('One\nTwo', [{ path: 'old.md', contents: 'gone soon' }]);
    assert.match((await run('update')).out, /No skills to update yet/);
    assert.equal((await run('install', '@Mara/tidy', '--yes')).code, 0);
    assert.match((await run('update')).out, /1 skill is up to date/);

    shared = version('One\nThree', [{ path: 'scripts/run.sh', contents: '#!/bin/sh\necho hi' }], [{ label: 'Includes scripts', detail: 'scripts/run.sh' }]);
    const asked = await run('update');

    assert.equal(asked.code, 1);
    assert.match(asked.problem, /Add --yes/);
    assert.match(asked.out, /- Two\n\s+\+ Three/);
    assert.match(asked.out, /New: scripts\/run\.sh\n\s+\+ #!\/bin\/sh/);
    assert.match(asked.out, /Removed: old\.md/);
    assert.match(asked.out, /New in this version:\n\s+! Includes scripts: scripts\/run\.sh/);
    assert.doesNotMatch(asked.out, /changed this skill yourself/);
    assert.match(readFileSync(join(skill, 'SKILL.md'), 'utf8'), /Two/, 'nothing changes without a yes');

    assert.equal((await run('update', 'tidy', '--yes')).code, 0);
    assert.match(readFileSync(join(skill, 'SKILL.md'), 'utf8'), /Three/);
    assert.equal(existsSync(join(skill, 'old.md')), false);
    assert.match(readFileSync(join(kept, 'replaced', readdirSync(join(kept, 'replaced'))[0], 'tidy/SKILL.md'), 'utf8'), /Two/);
    assert.match((await run('update')).out, /1 skill is up to date/);
});

test('edits are noticed and kept, and left alone while there is no new version', async () => {
    const { run, skill } = computer();

    shared = version('One');
    await run('install', '@mara/tidy', '--yes');
    writeFileSync(join(skill, 'SKILL.md'), 'mine');
    writeFileSync(join(skill, '.DS_Store'), '');
    assert.match((await run('update', '--yes')).out, /up to date/);
    assert.equal(readFileSync(join(skill, 'SKILL.md'), 'utf8'), 'mine');

    shared = version('Two');
    const { out } = await run('update', '--yes');
    const [, before] = /The version before is in (.+)/.exec(out);

    assert.match(out, /You’ve changed this skill yourself/);
    assert.equal(readFileSync(join(before, 'SKILL.md'), 'utf8'), 'mine');
});

test('a skill that is gone, or a service that is down, changes nothing here', async () => {
    const { run, skill } = computer();

    shared = version('One');
    await run('install', '@mara/tidy', '--yes');

    shared = null;
    assert.match((await run('update', '--yes')).out, /no longer there to update from/);
    shared = undefined;
    const down = await run('update', '--yes');
    assert.equal(down.code, 1);
    assert.match(down.problem, /Couldn’t check @mara\/tidy/);
    assert.ok(existsSync(join(skill, 'SKILL.md')));

    rmSync(skill, { recursive: true });
    assert.match((await run('update')).out, /taken off the list/);
    assert.match((await run('update')).out, /No skills to update yet/);
    assert.match((await run('update', 'nothing')).problem, /nothing to compare it with/);
});

test('a comparison is short, keeps its place, and shows hidden characters', () => {
    const before = Array.from({ length: 30 }, (_, at) => `line ${at}`);
    const after = before.with(10, 'changed').toSpliced(25, 0, '\u001b[2Kadded‮');

    assert.deepEqual(difference(before.join('\n'), after.join('\n')), [
        '  line 8', '  line 9', '- line 10', '+ changed', '  line 11', '  line 12', '…', '  line 23', '  line 24', '+ <1b>[2Kadded<202e>', '  line 25', '  line 26',
    ]);
    assert.deepEqual(difference('a\n', 'a\n'), []);
    assert.equal(difference('', 'x\n'.repeat(500)).length, 201);
    assert.ok(difference('a\n'.repeat(3000), 'b\n'.repeat(3000)).length === 201);
});
