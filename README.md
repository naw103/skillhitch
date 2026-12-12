# Promps

Keep the prompts and skills you reuse, check that they're clear, and use them in Claude Code, Codex and any MCP client.

This repository holds everything that runs on your computer: the `promps` command, an MCP server, and the plugin for Claude Code and Codex. It works on its own, with your prompts as Markdown files. Sign in to a free account at [promps.corgenlabs.com](https://promps.corgenlabs.com) to have the same library everywhere, see which prompts you use most, and share them.

## Install

You need Node 20 or later. There are no other dependencies.

```bash
npm i -g github:naw103/promps
```

## Use it

```bash
promps save review.md --title "Security code review" --tag review
promps list
promps run security-code-review --var language=TypeScript --var focus=auth
```

Mark the parts that change with double braces, like `{{language}}`. `promps run` asks for any you leave out.

Pipe something in and it fills the last empty variable:

```bash
git diff --staged | promps run commit-message
```

Start Claude Code or Codex with the filled prompt:

```bash
promps run plan-before-you-code --var task="add rate limiting" --in claude
```

Already have commands and prompts in Claude Code or Codex? `promps import` finds them, shows you the list and asks before it copies anything.

## Skills

Install a skill from your library, or one someone has shared:

```bash
promps install release-notes
promps install @author/release-notes --to codex
```

It shows the skill's files and anything in it that can run by itself, then asks. A shared skill is someone else's code: read it first. Installing over a skill moves the old one to `~/.promps/replaced`.

Add `--project` to install only for the project you're in. `promps import --skills` copies the skills you already have, with their text files, to your account. Hidden files are left out.

## Claude Code

```bash
claude plugin marketplace add naw103/promps
claude plugin install promps@promps
```

Start Claude Code, run `/mcp`, choose `promps` and sign in. Then:

```
/promps commit-message
/promps find review
/promps save
```

## Codex

```bash
codex plugin marketplace add naw103/promps
codex plugin add promps@promps
codex mcp login promps
```

Then ask for a prompt by name.

## Without an account

`promps mcp` serves the files on your computer to any MCP client, with nothing sent anywhere:

```bash
claude mcp add promps -- npx -y github:naw103/promps mcp
codex mcp add promps -- npx -y github:naw103/promps mcp
```

## Clarity checks

`promps check` scores a prompt from 0 to 100 on fixed rules: a clear task, an output format, limits, a way to tell if it worked, and a length. No model is involved, so the same prompt always gets the same score.

```bash
promps check prompts/triage.md
promps check prompts/triage.md --min 75   # exits 1 below 75, for CI
```

The rules are in [`lib/clarity.mjs`](lib/clarity.mjs), and you can use them from JavaScript:

```js
import { assess } from 'promps';

assess('fix the bug in {{file}}').score; // 25
```

## Where things are kept

| What | Where |
| --- | --- |
| Prompts, without an account | `~/.promps/prompts/*.md` |
| Your sign-in | `~/.promps/credentials.json`, readable only by you |

Set `PROMPS_HOME` to use another folder. For scripts, make a token in your account's Settings and set `PROMPS_TOKEN`.

The values you give a prompt's variables are filled in on your computer by the `promps` command. When Claude Code or Codex uses the hosted MCP server, they pass through that server and aren't stored.

## Develop

```bash
node --test
```

Bug reports and pull requests are welcome. If you change a clarity rule, update `test/fixtures/clarity.json` too: the hosted service is tested against the same file.

## License

[MIT](LICENSE)
