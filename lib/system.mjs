import { spawn, spawnSync } from 'node:child_process';
import { openSync } from 'node:fs';

export function openInBrowser(url) {
    const [command, ...args] =
        process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url];

    if (process.env.SKILLHITCH_NO_BROWSER) return;

    // A computer with no browser still has the printed address.
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

export function isInstalled(command) {
    return !spawnSync(command, ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' }).error;
}

/** Run a command in this terminal and give back how it ended. The arguments never pass through a shell. */
export function run(command, args) {
    return new Promise((resolve, reject) => {
        spawn(command, args, { stdio: [keyboard(), 'inherit', 'inherit'] })
            .on('error', () => reject(new Error(`Can’t start ${command}. Is it installed?`)))
            .on('close', (code) => resolve(code ?? 1));
    });
}

/** What the person types into. When a prompt was piped in, standard input is spent, so this goes to the terminal itself. */
function keyboard() {
    if (process.stdin.isTTY || process.platform === 'win32') return 'inherit';

    try {
        return openSync('/dev/tty', 'r');
    } catch {
        return 'inherit';
    }
}
