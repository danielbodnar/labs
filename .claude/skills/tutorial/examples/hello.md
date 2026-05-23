---
kind: tutorial
title: Hello, Tutorial Driver
description: Smoke test for the tutorial skill — exercises bash, verify, and a doc-only block.
playground:
  name: ubuntu-24-04
---

# Hello, Tutorial Driver

This tutorial exercises every executor the driver supports.
It is used by the skill's verification step; if it passes end-to-end,
the driver is wired correctly.

## Step 1 — print a line

```bash
echo "hello from the tutorial driver"
```

## Step 2 — create and read a file in the sandbox

```bash
echo "tutorial contents" > /workspace/note.txt
cat /workspace/note.txt
```

## Step 3 — verify the file exists

```verify
test -f /workspace/note.txt && echo "verified"
```

## Step 4 — a documentation-only block (not executed)

```yaml
just: documentation
not: executed
```

## Step 5 — arithmetic in bash

```bash
echo $(( 6 * 7 ))
```

## Step 6 — wrap up

```bash
echo "done"
```
