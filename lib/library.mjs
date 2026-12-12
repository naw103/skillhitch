import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assess } from './clarity.mjs';
import { format, parse, slugify } from './files.mjs';
import { refresh } from './sign-in.mjs';
import { credentials, home, keep } from './settings.mjs';

/** The person's library: their account when they're signed in, or the files on this computer. */
export function open() {
    const signIn = credentials();

    return signIn ? new HostedLibrary(signIn) : new LocalLibrary(join(home(), 'prompts'));
}

export class LocalLibrary {
    constructor(folder) {
        this.folder = folder;
        this.place = folder;
    }

    async all(query = '') {
        if (!existsSync(this.folder)) return [];

        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const runs = this.#runs();

        return readdirSync(this.folder)
            .filter((name) => name.endsWith('.md'))
            .map((name) => this.#read(name.slice(0, -3), runs))
            .filter((prompt) => {
                const text = [prompt.title, prompt.body, prompt.collection, ...prompt.tags].join(' ').toLowerCase();

                return words.every((word) => text.includes(word));
            })
            .sort((a, b) => b.runs - a.runs || a.title.localeCompare(b.title));
    }

    async get(name) {
        // The name becomes a file name, so only a slug may reach the disk.
        const slug = slugify(name);

        return existsSync(this.#path(slug)) ? this.#read(slug, this.#runs()) : null;
    }

    async save({ slug, title, body, collection, tags }) {
        const existing = slug ? await this.get(slug) : null;

        if (slug && !existing) throw new Error(`No prompt is called “${slug}”.`);
        if (!existing && (!title || !body)) throw new Error('A new prompt needs a title and its text.');

        const prompt = {
            title: title ?? existing.title,
            body: body ?? existing.body,
            collection: collection ?? existing?.collection,
            tags: tags ?? existing?.tags,
        };
        const name = existing?.slug ?? this.#free(slugify(prompt.title));

        mkdirSync(this.folder, { recursive: true });
        // Write beside it and move, so stopping halfway can't leave half a prompt.
        writeFileSync(`${this.#path(name)}.tmp`, format(prompt));
        renameSync(`${this.#path(name)}.tmp`, this.#path(name));

        return this.get(name);
    }

    async remove(name) {
        const prompt = await this.get(name);

        if (prompt) rmSync(this.#path(prompt.slug));

        return Boolean(prompt);
    }

    async ran(prompt) {
        const runs = this.#runs();

        runs[prompt.slug] = (runs[prompt.slug] ?? 0) + 1;
        mkdirSync(this.folder, { recursive: true });
        writeFileSync(join(this.folder, 'runs.json'), `${JSON.stringify(runs, null, 4)}\n`);
    }

    async add(prompts) {
        const known = new Set((await this.all()).map((prompt) => prompt.body));
        let added = 0;

        for (const prompt of prompts) {
            if (known.has(prompt.body.trim())) continue;

            await this.save({ ...prompt, collection: prompt.collection ?? 'Imported' });
            known.add(prompt.body.trim());
            added += 1;
        }

        return { added, skipped: prompts.length - added };
    }

    #read(slug, runs) {
        const { details, body } = parse(readFileSync(this.#path(slug), 'utf8'));
        const tags = Array.isArray(details.tags) ? details.tags : details.tags ? [details.tags] : [];

        return {
            kind: 'prompt',
            slug,
            title: details.title || slug,
            body,
            collection: details.collection || 'Unsorted',
            tags,
            hints: {},
            score: assess(body).score,
            runs: runs[slug] ?? 0,
        };
    }

    #runs() {
        try {
            return JSON.parse(readFileSync(join(this.folder, 'runs.json'), 'utf8'));
        } catch {
            return {};
        }
    }

    #free(base) {
        let slug = base;

        for (let number = 2; existsSync(this.#path(slug)); number += 1) slug = `${base}-${number}`;

        return slug;
    }

    #path(slug) {
        return join(this.folder, `${slug}.md`);
    }
}

export class HostedLibrary {
    constructor(signIn) {
        this.signIn = signIn;
        this.place = signIn.url;
    }

    async all(query = '') {
        const { prompts } = await this.#send('GET', `/prompts?q=${encodeURIComponent(query)}`);


        return prompts.map(simplify);
    }

    async get(name) {
        const shared = /^@([a-z0-9-]+)\/([a-z0-9-]+)$/i.exec(name.trim());
        const path = shared ? `/public/${shared[1]}/${shared[2]}` : `/prompts/${slugify(name)}`;
        const prompt = await this.#send('GET', path, undefined, { missing: null });

        return prompt && { ...simplify(prompt), shared: Boolean(shared), skill: skillOf(prompt, shared && this.signIn.url) };
    }

    async save({ slug, title, body, collection, tags }) {
        const changes = Object.fromEntries(
            Object.entries({ title, body, collection, tags }).filter(([, value]) => value !== undefined),
        );

        return simplify(
            slug ? await this.#send('PATCH', `/prompts/${slugify(slug)}`, changes) : await this.#send('POST', '/prompts', changes),
        );
    }

    async remove(name) {
        return (await this.#send('DELETE', `/prompts/${slugify(name)}`, undefined, { missing: false })) !== false;
    }

    async ran(prompt) {
        if (!prompt.shared) await this.#send('POST', `/prompts/${prompt.slug}/runs`, {});
    }

    async add(prompts) {
        const total = { added: 0, skipped: 0, failed: [] };
        const plain = prompts.filter((prompt) => prompt.kind !== 'skill');
        const batches = prompts.filter((prompt) => prompt.kind === 'skill').map((skill) => [skill]);

        for (let start = 0; start < plain.length; start += 50) batches.push(plain.slice(start, start + 50));

        for (const batch of batches) {
            try {
                const { added, skipped } = await this.#send('POST', '/import', { prompts: batch });

                total.added += added;
                total.skipped += skipped;
            } catch (error) {
                // One skill the service won't take shouldn't stop the rest.
                if (batch[0].kind !== 'skill' || error.status !== 422) throw error;

                total.failed.push({ title: batch[0].title, reason: error.message });
            }
        }

        return total;
    }

    me() {
        return this.#send('GET', '/me');
    }

    async #send(method, path, body, { missing } = {}) {
        let response = await this.#request(method, path, body);

        if (response.status === 401 && this.signIn.refresh) {
            this.signIn = await refresh(this.signIn);
            keep(this.signIn);
            response = await this.#request(method, path, body);
        }
        if (response.status === 404 && missing !== undefined) return missing;
        if (response.status === 401) throw new Error('Your sign-in has ended. Run `skillhitch login`.');
        if (!response.ok) {
            const problem = await response.json().catch(() => null);

            const error = new Error(problem?.message ?? `SkillHitch answered with an error (${response.status}).`);

            throw Object.assign(error, { status: response.status });
        }

        return response.status === 204 ? undefined : response.json();
    }

    async #request(method, path, body) {
        try {
            return await fetch(`${this.signIn.url}/api/v1${path}`, {
                method,
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${this.signIn.access}`,
                    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                },
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: AbortSignal.timeout(20_000),
            });
        } catch (error) {
            throw new Error(`Can’t reach ${this.signIn.url}. Check your connection.`, { cause: error });
        }
    }
}

/** A skill anyone can read, which needs no account. */
export async function sharedSkill(url, author, slug) {
    let response;

    try {
        response = await fetch(`${url}/api/v1/public/${author}/${slug}`, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(20_000),
        });
    } catch (error) {
        throw new Error(`Can’t reach ${url}. Check your connection.`, { cause: error });
    }

    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`SkillHitch answered with an error (${response.status}).`);

    const prompt = await response.json();

    return { ...simplify(prompt), skill: skillOf(prompt, url) };
}

function skillOf(prompt, sharedAt) {
    if (prompt.kind !== 'skill') return null;

    return {
        slug: prompt.slug,
        title: prompt.title,
        description: prompt.description,
        source: prompt.skill.source,
        files: prompt.skill.files,
        cautions: prompt.skill.cautions,
        ...(sharedAt && { author: prompt.author, page: `${sharedAt}/@${prompt.author}/${prompt.slug}` }),
    };
}

function simplify(prompt) {
    return {
        kind: prompt.kind ?? 'prompt',
        slug: prompt.slug,
        title: prompt.title,
        body: prompt.body,
        collection: prompt.collection,
        tags: prompt.tags,
        hints: prompt.hints ?? {},
        score: prompt.score,
        runs: prompt.runs?.all ?? 0,
    };
}
