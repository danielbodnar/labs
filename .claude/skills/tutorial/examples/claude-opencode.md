---
kind: tutorial
title: Driving Claude Code and opencode from a Tutorial
description: Demonstrates ```claude``` and ```opencode``` fenced blocks.
playground:
  name: ubuntu-24-04
---

# Driving sub-agents from a tutorial

When a fenced block uses `claude` or `opencode` as its language,
the driver spawns the corresponding CLI with the block body as the prompt.
If the CLI isn't installed, the step is skipped with a warning.

## Step 1 — ask Claude something tiny

```claude
Reply with exactly the word: pong
```

## Step 2 — ask opencode something tiny

```opencode
Reply with exactly the word: pong
```

## Step 3 — show that bash still works after a sub-agent call

```bash
echo "post-subagent step"
```
