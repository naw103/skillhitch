import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const HOSTED = 'https://promps.corgenlabs.com';

export function home() {
    return process.env.PROMPS_HOME || join(homedir(), '.promps');
}

const file = () => join(home(), 'credentials.json');

/** The sign-in this computer holds. `PROMPS_TOKEN` wins, for scripts and build servers. */
export function credentials() {
    if (process.env.PROMPS_TOKEN) {
        return { url: address(process.env.PROMPS_URL || HOSTED), access: process.env.PROMPS_TOKEN };
    }

    try {
        return JSON.parse(readFileSync(file(), 'utf8'));
    } catch {
        return null;
    }
}

export function keep(signIn) {
    mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
    writeFileSync(file(), `${JSON.stringify(signIn, null, 4)}\n`, { mode: 0o600 });
}

export function forget() {
    rmSync(file(), { force: true });
}

/** A service address without its trailing slash. Plain http is only for this computer, since it would expose the token. */
export function address(url) {
    const parsed = new URL(url);

    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
        throw new Error('Use an https address.');
    }

    return parsed.href.replace(/\/+$/, '');
}
