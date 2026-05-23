# tutorial skill

Interactive runner for iximiuz Labs tutorial markdown. Parses any file with
`kind: tutorial` frontmatter and walks its fenced code blocks step-by-step
in one of three sandboxes:

- **just-bash** (default): virtual in-memory bash via [`bash-tool`](https://www.npmjs.com/package/bash-tool) + [`just-bash`](https://www.npmjs.com/package/just-bash)
- **shell** (`--shell`): real local `/bin/bash`
- **remote** (`--remote`): real iximiuz Labs playground via [`labctl`](https://github.com/iximiuz/labctl)

Also dispatches `claude` and `opencode` fences as sub-CLIs.

See [`SKILL.md`](./SKILL.md) for the full agent-facing docs.

## Quick start

```sh
bun install
bun run driver.ts examples/hello.md --auto
```

## Files

- `driver.ts` — single-file Node/Bun driver (~270 LOC)
- `examples/hello.md` — smoke tutorial (verified end-to-end)
- `examples/claude-opencode.md` — demonstrates sub-agent fences
- `.tutorial-state.json` — auto-created; holds active remote playground id
