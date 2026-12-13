<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-on-dark.svg">
    <img src="assets/logo.svg" alt="SkillHitch" height="48">
  </picture>
</h1>

Keep the prompts and skills you reuse, check that they're clear, and use them in Claude Code, Codex and any MCP client.

This repository holds everything that runs on your computer: the `skillhitch` command, an MCP server, and the plugin for Claude Code and Codex. It works on its own, with your prompts as Markdown files. Sign in to a free account at [skillhitch.com](https://skillhitch.com) to have the same library everywhere, see which prompts you use most, and share them.

## Install

You need Node 20 or later. There are no other dependencies.

```bash
npm i -g github:naw103/skillhitch
```

## Use it

```bash
skillhitch save review.md --title "Security code review" --tag review
skillhitch list
skillhitch run security-code-review --var language=TypeScript --var focus=auth
```

Mark the parts that change with double braces, like `{{language}}`. `skillhitch run` asks for any you leave out.

Pipe something in and it fills the last empty variable:

```bash
git diff --staged | skillhitch run commit-message
```

Start Claude Code or Codex with the filled prompt:

```bash
skillhitch run plan-before-you-code --var task="add rate limiting" --in claude
```

Already have commands and prompts in Claude Code or Codex? `skillhitch import` finds them, shows you the list and asks before it copies anything.

## Skills

Install a skill from your library, or one someone has shared:

```bash
skillhitch install release-notes
skillhitch install @author/release-notes --to codex
```

It shows the skill's files and anything in it that can run by itself, then asks. A shared skill is someone else's code: read it first. Installing over a skill moves the old one to `~/.skillhitch/replaced`.

See what's changed in the skills you installed, and update them:

```bash
skillhitch update
skillhitch update @author/release-notes
```

It shows every changed line, and anything new that can run by itself, before it asks. The version you had moves to `~/.skillhitch/replaced`, with any edits of your own.

Add `--project` to install only for the project you're in. `skillhitch import --skills` copies the skills you already have, with their text files, to your account. Hidden files are left out.

## Claude Code

```bash
claude plugin marketplace add naw103/skillhitch
claude plugin install skillhitch@skillhitch
```

Start Claude Code, run `/mcp`, choose `skillhitch` and sign in. Then:

```
/skillhitch commit-message
/skillhitch find review
/skillhitch save
```

## Codex

```bash
codex plugin marketplace add naw103/skillhitch
codex plugin add skillhitch@skillhitch
codex mcp login skillhitch
```

Then ask for a prompt by name.

## Without an account

`skillhitch mcp` serves the files on your computer to any MCP client, with nothing sent anywhere:

```bash
claude mcp add skillhitch -- npx -y github:naw103/skillhitch mcp
codex mcp add skillhitch -- npx -y github:naw103/skillhitch mcp
```

## Clarity checks

`skillhitch check` scores a prompt from 0 to 100 on fixed rules: a clear task, an output format, limits, a way to tell if it worked, and a length. No model is involved, so the same prompt always gets the same score.

```bash
skillhitch check prompts/triage.md
skillhitch check prompts/triage.md --min 75   # exits 1 below 75, for CI
```

The rules are in [`lib/clarity.mjs`](lib/clarity.mjs), and you can use them from JavaScript:

```js
import { assess } from 'skillhitch';

assess('fix the bug in {{file}}').score; // 25
```

## Where things are kept

| What | Where |
| --- | --- |
| Prompts, without an account | `~/.skillhitch/prompts/*.md` |
| Which skills you installed, and from where | `~/.skillhitch/installed.json` |
| Your sign-in | `~/.skillhitch/credentials.json`, readable only by you |

Set `SKILLHITCH_HOME` to use another folder. For scripts, make a token in your account's Settings and set `SKILLHITCH_TOKEN`.

The values you give a prompt's variables are filled in on your computer by the `skillhitch` command. When Claude Code or Codex uses the hosted MCP server, they pass through that server and aren't stored.

## Develop

```bash
node --test
```

Bug reports and pull requests are welcome. If you change a clarity rule, update `test/fixtures/clarity.json` too: the hosted service is tested against the same file.

## License

[MIT](LICENSE)
