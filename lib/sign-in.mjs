import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { openInBrowser } from './system.mjs';

const random = () => randomBytes(32).toString('base64url');

/** Sign in through the browser: OAuth with PKCE, and a redirect back to this computer. */
export async function signIn(url, { onAddress }) {
    const metadata = await json(`${url}/.well-known/oauth-authorization-server`);
    const verifier = random();
    const state = random();
    const server = createServer();

    await new Promise((ready, failed) => server.once('error', failed).listen(0, '127.0.0.1', ready));

    try {
        const redirect = `http://127.0.0.1:${server.address().port}/callback`;
        const client = await json(metadata.registration_endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client_name: 'SkillHitch CLI', redirect_uris: [redirect] }),
        });
        const address = new URL(metadata.authorization_endpoint);

        address.search = new URLSearchParams({
            response_type: 'code',
            client_id: client.client_id,
            redirect_uri: redirect,
            code_challenge: createHash('sha256').update(verifier).digest('base64url'),
            code_challenge_method: 'S256',
            state,
        }).toString();

        const answered = answer(server, state);

        onAddress(address.href);
        openInBrowser(address.href);

        const code = await answered;

        return await exchange(url, metadata.token_endpoint, client.client_id, {
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirect,
            code_verifier: verifier,
        });
    } finally {
        server.close();
        server.closeAllConnections();
    }
}

export function refresh({ url, client, refresh: token }) {
    return exchange(url, `${url}/oauth/token`, client, { grant_type: 'refresh_token', refresh_token: token }).catch(() => {
        throw new Error('Your sign-in has ended. Run `skillhitch login`.');
    });
}

export async function revoke({ url, access }) {
    await fetch(`${url}/oauth/revoke`, { method: 'POST', body: new URLSearchParams({ token: access }) });
}

async function exchange(url, endpoint, client, fields) {
    const issued = await json(endpoint, { method: 'POST', body: new URLSearchParams({ client_id: client, ...fields }) });

    return { url, client, access: issued.access_token, refresh: issued.refresh_token };
}

function answer(server, state) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Nobody finished signing in. Try again.')), 5 * 60_000);

        server.on('request', (request, response) => {
            const url = new URL(request.url, 'http://127.0.0.1');

            if (url.pathname !== '/callback') {
                response.writeHead(404).end();
                return;
            }

            const trusted = url.searchParams.get('state') === state;
            const code = trusted ? url.searchParams.get('code') : null;

            response
                .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
                .end(page(code ? 'You’re signed in' : 'Sign-in didn’t finish', 'You can close this tab and go back to your terminal.'));

            // Another page could call this address, so an answer that isn't ours changes nothing.
            if (!trusted) return;

            clearTimeout(timer);
            if (code) resolve(code);
            else reject(new Error('Sign-in was cancelled.'));
        });
    });
}

function page(title, text) {
    return `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;background:#f6f5f1;color:#1d1b18;display:grid;place-content:center;height:90vh;text-align:center"><h1 style="font-size:24px">${title}</h1><p>${text}</p>`;
}

async function json(url, options) {
    let response;

    try {
        response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
        throw new Error(`Can’t reach ${new URL(url).origin}. Check your connection.`, { cause: error });
    }

    if (!response.ok) throw new Error(`${new URL(url).origin} answered with an error (${response.status}).`);

    return response.json();
}
