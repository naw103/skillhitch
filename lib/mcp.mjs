import { createInterface } from 'node:readline';
import { assess, fill, variables } from './clarity.mjs';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';

const INSTRUCTIONS =
    "SkillHitch is the user's own prompt library. When they name a saved prompt, or ask to run, find or save one, use these tools. get_prompt returns the prompt with its variables filled: carry it out as the user's request. Ask for any variable it reports as missing instead of guessing.";

const TOOLS = [
    {
        name: 'search_prompts',
        title: 'Search prompts',
        description: 'Find prompts by words in the title, text, tags or collection. Leave query empty to list everything.',
        inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words to look for.' } } },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'get_prompt',
        title: 'Get a prompt',
        description: 'Get one prompt with its {{variables}} filled in, ready to carry out. Counts as a run unless preview is true.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: "The prompt's slug, such as security-code-review." },
                variables: { type: 'object', additionalProperties: { type: 'string' }, description: 'A value for each variable in the prompt.' },
                preview: { type: 'boolean', description: 'True to read the prompt without counting a run.' },
            },
            required: ['name'],
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'save_prompt',
        title: 'Save a prompt',
        description: 'Save a prompt to the library, or change one by passing its slug. Write the parts that vary as {{variable}}. Only use this when the user asks to save or change a prompt.',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string', maxLength: 120 },
                text: { type: 'string', maxLength: 20000, description: 'The prompt itself.' },
                collection: { type: 'string', maxLength: 40, description: 'Such as Coding, Writing or Research.' },
                tags: { type: 'array', items: { type: 'string' }, maxItems: 12 },
                slug: { type: 'string', description: 'An existing prompt to change. Leave it out to save a new one.' },
            },
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
        name: 'check_prompt',
        title: "Check a prompt's clarity",
        description: 'Score a prompt from 0 to 100 and say what is missing: task, format, scope, success criteria, length. Use the findings to propose a better version, then offer to save it.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', maxLength: 20000, description: 'Prompt text to check.' },
                name: { type: 'string', description: 'Or the slug of a saved prompt.' },
            },
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
];

class Fault extends Error {
    constructor(code, message, data) {
        super(message);
        this.code = code;
        this.data = data;
    }
}

/** Serve a library to an MCP client over standard input and output. */
export async function serve(library, version, { input = process.stdin, output = process.stdout } = {}) {
    for await (const line of createInterface({ input })) {
        if (!line.trim()) continue;

        const reply = await handle(library, version, line);

        if (reply) output.write(`${JSON.stringify(reply)}\n`);
    }
}

export async function handle(library, version, line) {
    let message;

    try {
        message = JSON.parse(line);
    } catch {
        return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'The message isn’t valid JSON.' } };
    }

    if (message?.id === undefined || message.id === null) return null;

    const { id, method, params = {} } = message;
    const asked = params._meta?.[VERSION_KEY];

    try {
        if (asked !== undefined && asked !== MODERN) {
            throw new Fault(-32022, 'Unsupported protocol version.', { supported: [MODERN, ...LEGACY], requested: asked });
        }

        const result = await dispatch(library, version, method, params);

        if (asked) {
            result.resultType = 'complete';
            if (String(method).endsWith('/list') || method === 'server/discover') Object.assign(result, { ttlMs: 5_000, cacheScope: 'private' });
        }

        return { jsonrpc: '2.0', id, result };
    } catch (error) {
        const { code = -32603, data } = error instanceof Fault ? error : {};

        return { jsonrpc: '2.0', id, error: { code, message: error.message, ...(data && { data }) } };
    }
}

async function dispatch(library, version, method, params) {
    const about = {
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'skillhitch', title: 'SkillHitch', version },
        instructions: INSTRUCTIONS,
    };

    switch (method) {
        case 'initialize':
            return { protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], ...about };
        case 'server/discover':
            return { supportedVersions: [MODERN, ...LEGACY], ...about };
        case 'ping':
            return {};
        case 'tools/list':
            return { tools: TOOLS };
        case 'tools/call':
            return call(library, params);
        case 'prompts/list':
            return {
                prompts: (await library.all()).slice(0, 200).map((prompt) => ({
                    name: prompt.slug,
                    title: prompt.title,
                    description: `${prompt.collection} · clarity ${prompt.score}`,
                    arguments: variables(prompt.body).map((name) => ({ name, description: prompt.hints[name] ?? '', required: true })),
                })),
            };
        case 'prompts/get': {
            const prompt = await find(library, params.name);

            await library.ran(prompt);

            return {
                description: prompt.title,
                messages: [{ role: 'user', content: { type: 'text', text: fill(prompt.body, texts(params.arguments)) } }],
            };
        }
        default:
            throw new Fault(-32601, `Unknown method “${method}”.`);
    }
}

async function call(library, { name, arguments: given = {} }) {
    const tools = { search_prompts: search, get_prompt: get, save_prompt: save, check_prompt: check };

    if (!Object.hasOwn(tools, name)) throw new Fault(-32602, `Unknown tool “${name}”.`);

    try {
        return { content: [{ type: 'text', text: await tools[name](library, given) }], isError: false };
    } catch (error) {
        // The model can act on these, so they come back as the tool's answer rather than a protocol error.
        return { content: [{ type: 'text', text: error.message }], isError: true };
    }
}

async function search(library, { query = '' }) {
    const found = await library.all(String(query));

    if (!found.length) return 'No saved prompts match.';

    return JSON.stringify(
        found.slice(0, 50).map((prompt) => ({
            name: prompt.slug,
            title: prompt.title,
            collection: prompt.collection,
            variables: variables(prompt.body),
            clarity: prompt.score,
            preview: prompt.body.replaceAll(/\s+/g, ' ').slice(0, 140),
        })),
        null,
        2,
    );
}

async function get(library, { name, variables: values, preview }) {
    const prompt = await find(library, name);
    const filled = fill(prompt.body, texts(values));
    const missing = variables(filled);

    if (!missing.length) {
        if (preview !== true) await library.ran(prompt);

        return filled;
    }

    const wanted = missing.map((variable) => (prompt.hints[variable] ? `- ${variable} (for example: ${prompt.hints[variable]})` : `- ${variable}`));

    return `${filled}\n\n---\nStill needs a value for:\n${wanted.join('\n')}\nAsk the user, then call get_prompt again with every variable.`;
}

async function save(library, { slug, title, text, collection, tags }) {
    const prompt = await library.save({ slug, title, body: text, collection, tags });

    return `${slug ? 'Updated' : 'Saved'} “${prompt.title}” as ${prompt.slug}. Clarity ${prompt.score}.`;
}

async function check(library, { text, name }) {
    if (!text && !name) throw new Error('Pass the text to check, or the name of a saved prompt.');

    return JSON.stringify(assess(text || (await find(library, name)).body), null, 2);
}

async function find(library, name) {
    const prompt = name ? await library.get(String(name)) : null;

    if (!prompt) throw new Fault(-32602, name ? `No prompt is called “${name}”. Use search_prompts to find it.` : 'Say which prompt: pass its name.');

    return prompt;
}

function texts(values) {
    return Object.fromEntries(Object.entries(values ?? {}).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]));
}
