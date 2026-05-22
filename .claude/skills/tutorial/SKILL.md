---
name: tutorial
description: Run an iximiuz Labs tutorial as an interactive walk — execute bash, ssh, claude, opencode, and verify fenced blocks against a local just-bash sandbox, a real local shell, or a remote labctl playground, with an optional SSH drop-in. Use when the user says "run tutorial X", "walk me through this lab", "play this tutorial", "start a playground", "ssh into the playground", or "open an interactive lab".
argument-hint: <tutorial-path-or-name> [--remote|--shell] [--auto] [--keep]
---

Interactive runner that turns iximiuz Labs tutorial markdown into a driven,
step-by-step walk. The driver parses the tutorial frontmatter (matching
`content-samples/sample-tutorial/index.md`), enumerates fenced code blocks,
and executes each one in the chosen sandbox.

All paths below are relative to this skill directory
(`.claude/skills/tutorial/`).

## Fence DSL

| Fence | Executor |
|---|---|
| ```` ```bash ```` / ```` ```sh ```` | active sandbox (just-bash, shell, or labctl ssh) |
| ```` ```ssh ```` | force `labctl ssh $PLAY -- <body>` (errors without `--remote`) |
| ```` ```claude ```` | spawns `claude -p "<body>"`; gracefully skips if `claude` isn't on PATH |
| ```` ```opencode ```` | spawns `opencode run "<body>"`; gracefully skips if missing |
| ```` ```verify ```` | runs body, prints ✓/✗ based on exit code; never aborts the walk |
| any other lang | rendered, NOT executed |

Interactive prompts between steps: `Enter` runs, `s` skips, `q` quits.
Pass `--auto` to run non-interactively.

## Run (agent path)

One-time install:

```sh
cd .claude/skills/tutorial && bun install
```

Default — local virtual sandbox via bash-tool + just-bash:

```sh
bun run driver.ts examples/hello.md --auto
```

Real local shell (no isolation, runs against host):

```sh
bun run driver.ts examples/hello.md --auto --shell
```

Remote — spins up a real iximiuz Labs playground via labctl, runs every
`bash`/`sh`/`ssh` block via `labctl ssh <id> --`, and tears it down at the
end (use `--keep` to leave it running):

```sh
bun run driver.ts examples/hello.md --remote --auto --keep
```

After a `--remote --keep` run, drop into an interactive SSH session against
the still-running playground:

```sh
bun run driver.ts --ssh
```

One-shot sub-agent calls (no tutorial needed):

```sh
bun run driver.ts --claude   "Reply with the single word: pong"
bun run driver.ts --opencode "Reply with the single word: pong"
```

List available tutorials under `content-samples/` and `tutorials/`:

```sh
bun run driver.ts --list
```

## Prerequisites

- `bun` (or `node>=20` + `tsx`). Tested with bun 1.3.11.
- `claude` on PATH — only required for ```` ```claude ```` fences and
  `--claude`. Otherwise skipped with a warning.
- `opencode` on PATH — only required for ```` ```opencode ```` fences and
  `--opencode`.
- `labctl` on PATH and `labctl auth login` completed — only required for
  `--remote` and `--ssh`. Install:
  ```sh
  curl -sf https://labs.iximiuz.com/cli/install.sh | sh
  export PATH="$HOME/.iximiuz/labctl/bin:$PATH"
  labctl auth login
  ```

## Authoring a tutorial

Any file with `kind: tutorial` frontmatter works. A minimal example
(`examples/hello.md` is the verified version):

```markdown
---
kind: tutorial
title: My tutorial
playground:
  name: ubuntu-24-04
---

# Step 1
Some prose.
```bash
echo hi
```

# Step 2 — verify
```verify
test -f /workspace/hi.txt
```
```

The `playground.name` from frontmatter is what `--remote` will start
unless overridden with `--playground <name>`.

## Gotchas

- **`createJustBashSandbox` is not re-exported** from `bash-tool`'s public
  `index.js` (1.3.16). The driver wires just-bash itself via
  `createBashTool({ sandbox: new Bash({ cwd: "/workspace" }) })` — that's
  the documented "Custom just-bash instance" shape from the bash-tool
  README and is the path you should copy.
- **just-bash is virtual.** It has its own in-memory filesystem; `/workspace`
  exists inside the sandbox but not on the host. Tutorial bash blocks that
  rely on real-host binaries (docker, kubectl, apt-get) will not work in
  `just-bash` mode — use `--shell` for the host or `--remote` for a
  playground.
- **`labctl auth whoami` exits 0 even when not logged in.** It prints
  `"Not logged in."` to stdout. The driver greps for that string in
  addition to the exit code — don't rely on exit code alone.
- **`ssh` fences without `--remote` are skipped, not errored.** Intentional:
  lets the same tutorial work in both modes with the ssh step becoming a
  no-op locally.
- **`verify` blocks never abort the walk.** A failed verify prints ✗ and
  moves on — the walk only prompts continue/abort on failed non-verify
  blocks.
- **State file** is `.tutorial-state.json` in this directory. It persists
  the active remote playground id between `--remote --keep` and `--ssh`
  invocations. Delete it if `--ssh` complains about a stale id.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `SyntaxError: Export named 'createJustBashSandbox' not found` | Use `createBashTool({ sandbox: new Bash(...) })` — that's what the driver does. The internal `createJustBashSandbox` helper isn't part of the public API. |
| `Error: failed to start playground: ... authentication required` | `labctl auth login` (the precheck catches this, but if the playground call still fails it's likely a session expiry). |
| `claude` fence prints garbage / refuses to answer | The block body is sent verbatim to `claude -p`. Avoid embedding unrelated repo context in the prompt. |
| Step output truncated | The driver caps subprocess buffers at 16 MiB. Tutorials that produce more output should pipe to `head`/`tail`. |
