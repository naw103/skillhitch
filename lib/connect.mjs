import { isInstalled, run } from './system.mjs';

const REPOSITORY = 'naw103/promps';

/** The commands that set a tool up, run with the tool's own command line. */
export function steps(tool) {
    switch (tool) {
        case 'claude-code':
            return {
                program: 'claude',
                commands: [
                    ['claude', ['plugin', 'marketplace', 'add', REPOSITORY]],
                    ['claude', ['plugin', 'install', 'promps@promps']],
                ],
                next: 'Start Claude Code, run /mcp, choose promps and sign in. Then try /promps.',
            };
        case 'codex':
            return {
                program: 'codex',
                commands: [
                    ['codex', ['plugin', 'marketplace', 'add', REPOSITORY]],
                    ['codex', ['plugin', 'add', 'promps@promps']],
                    ['codex', ['mcp', 'login', 'promps']],
                ],
                next: 'Start Codex and ask for one of your prompts by name.',
            };
        default:
            return null;
    }
}

export async function connect(tool) {
    const plan = steps(tool);

    if (!plan) throw new Error('Choose claude-code or codex. For anything else that speaks MCP, use `promps mcp` as the command.');
    if (!isInstalled(plan.program)) throw new Error(`Install ${plan.program} first, then run this again.`);

    for (const [program, args] of plan.commands) {
        console.log(`$ ${program} ${args.join(' ')}`);

        // A marketplace that's already there is fine, and the later steps say if something is really wrong.
        if ((await run(program, args)) !== 0 && !args.includes('marketplace')) {
            throw new Error(`That step failed: ${program} ${args.join(' ')}`);
        }
    }

    return plan.next;
}
