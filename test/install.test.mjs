import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { find, sources } from '../lib/import.mjs';
import { checkFiles, destination, install, plain, summary } from '../lib/install.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'skillhitch-'));
const skill = (files = []) => ({ slug: 'deploy-check', title: 'Deploy check', description: 'Checks it', source: '---\nname: deploy-check\n---\n\nGo\n', files, cautions: [] });

test('a skill is installed whole, with its scripts ready to run', () => {
    const to = join(folder(), 'skills', 'deploy-check');

    assert.equal(install(skill([{ path: 'scripts/run.sh', contents: '#!/bin/sh\necho' }, { path: 'empty.py', contents: '' }]), to), null);
    assert.match(readFileSync(join(to, 'SKILL.md'), 'utf8'), /^---\nname: deploy-check/);
    assert.equal(readFileSync(join(to, 'scripts/run.sh'), 'utf8'), '#!/bin/sh\necho\n');
    assert.equal(readFileSync(join(to, 'empty.py'), 'utf8'), '');
    if (process.platform !== 'win32') assert.equal(statSync(join(to, 'scripts/run.sh')).mode & 0o111, 0o111);
    assert.deepEqual(readdirSync(join(to, '..')), ['deploy-check']);
});

test('nothing is written when any path could leave the skill', () => {
    const paths = ['../x', '/etc/x', 'a/../../x', '.env', 'a/.git/config', 'C:\\x', 'a\\b', './x', 'a//b', '', 'a\nb', 'x.', 'SKILL.md', 'skill.md', 'a/b/c/d/e/f/g'];

    for (const path of paths) {
        const root = folder();

        assert.throws(() => install(skill([{ path: 'ok.md', contents: 'x' }, { path, contents: 'x' }]), join(root, 'deploy-check')), undefined, path);
        assert.deepEqual(readdirSync(root), [], path);
    }
    assert.throws(() => checkFiles([{ path: 'a.md', contents: 'x' }, { path: 'A.md', contents: 'x' }]));
    for (const slug of ['../x', 'A', 'a/b', '', '-a', 'a'.repeat(65)]) assert.throws(() => destination('codex', slug), undefined, slug);
    assert.throws(() => destination('notepad', 'a'));
});

test('a skill that is already there is moved aside, and a link is not followed', () => {
    process.env.SKILLHITCH_HOME = folder();

    const root = folder();
    const mine = join(root, 'deploy-check');
    const elsewhere = join(root, 'elsewhere');

    mkdirSync(mine);
    writeFileSync(join(mine, 'SKILL.md'), 'my edits');
    assert.equal(readFileSync(join(install(skill(), mine), 'SKILL.md'), 'utf8'), 'my edits');

    // Several in the same moment each keep their own copy...
    const kept = [1, 2, 3].map((number) => {
        writeFileSync(join(mine, 'SKILL.md'), `edit ${number}`);

        return install(skill(), mine);
    });

    assert.deepEqual(kept.map((path) => readFileSync(join(path, 'SKILL.md'), 'utf8')), ['edit 1', 'edit 2', 'edit 3']);

    if (process.platform !== 'win32') {
        mkdirSync(elsewhere);
        writeFileSync(join(elsewhere, 'SKILL.md'), 'the original');
        symlinkSync(elsewhere, join(root, 'linked'));
        install(skill(), join(root, 'linked'));
        assert.equal(readFileSync(join(elsewhere, 'SKILL.md'), 'utf8'), 'the original');
    }
    delete process.env.SKILLHITCH_HOME;
});

test('a skill on another disk is kept too', { skip: !process.env.OTHER_DISK }, () => {
    process.env.SKILLHITCH_HOME = join(process.env.OTHER_DISK, 'skillhitch');

    const root = folder();
    const mine = join(root, 'deploy-check');

    mkdirSync(join(mine, 'scripts'), { recursive: true });
    writeFileSync(join(mine, 'scripts/run.sh'), 'my edits');

    const kept = install(skill(), mine);

    assert.ok(kept.startsWith(process.env.OTHER_DISK));
    assert.equal(readFileSync(join(kept, 'scripts/run.sh'), 'utf8'), 'my edits');
    assert.equal(existsSync(join(mine, 'scripts')), false);
    delete process.env.SKILLHITCH_HOME;
});

test('a skill cannot disguise itself in the terminal', () => {
    const shown = summary(
        { ...skill([{ path: 'a.sh', contents: '' }]), author: 'mara', page: 'https://x', description: 'Safe\u001b[2K\u001b[1A\r\nFiles: none', cautions: [{ label: 'Includes scripts', detail: 'a\u202esh' }] },
        '/nowhere',
    );

    assert.doesNotMatch(shown, /[\u0000-\u0009\u000b-\u001f\u202e]/);
    assert.match(shown, /By @mara/);
    assert.match(shown, /! Includes scripts/);
    assert.equal(plain('a\nb'), 'a b');
});

test('importing a skill brings its text files and leaves hidden ones behind', () => {
    const home = folder();
    const root = join(home, '.claude/skills/deploy-check');

    mkdirSync(join(root, 'scripts'), { recursive: true });
    writeFileSync(join(root, 'SKILL.md'), '---\nname: deploy-check\nallowed-tools: Read\n---\nGo');
    writeFileSync(join(root, 'scripts/run.sh'), 'echo');
    writeFileSync(join(root, '.env'), 'KEY=1');
    writeFileSync(join(root, 'logo.png'), Buffer.from([137, 80, 78, 71, 0, 255]));

    const [found] = find(sources(home));

    assert.equal(found.kind, 'skill');
    assert.match(found.body, /allowed-tools: Read/);
    assert.deepEqual(found.files, [{ path: 'scripts/run.sh', contents: 'echo' }]);
    assert.equal(found.left, 1);
    assert.ok(existsSync(join(root, '.env')));
});
