#!/usr/bin/env -S bun run
import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import matter from "gray-matter";
import kleur from "kleur";
import { createBashTool } from "bash-tool";
import { Bash } from "just-bash";

type SandboxKind = "just-bash" | "shell" | "remote";

interface Step {
  lang: string;
  body: string;
  startLine: number;
}

interface ParsedTutorial {
  path: string;
  title: string;
  playgroundName?: string;
  prose: string[];
  steps: Step[];
}

interface Cli {
  tutorialPath?: string;
  sandboxKind: SandboxKind;
  playgroundOverride?: string;
  auto: boolean;
  keep: boolean;
  fromStep: number;
  toStep: number;
  onlyStep?: number;
  oneShot?: { kind: "claude" | "opencode" | "ssh" | "list"; arg?: string };
}

const STATE_FILE = resolve(dirname(new URL(import.meta.url).pathname), ".tutorial-state.json");

function parseArgs(argv: string[]): Cli {
  const a = argv.slice(2);
  const cli: Cli = {
    sandboxKind: "just-bash",
    auto: false,
    keep: false,
    fromStep: 1,
    toStep: Infinity,
  };
  for (let i = 0; i < a.length; i++) {
    const t = a[i];
    if (t === "--remote") cli.sandboxKind = "remote";
    else if (t === "--shell") cli.sandboxKind = "shell";
    else if (t === "--sandbox") cli.sandboxKind = a[++i] as SandboxKind;
    else if (t === "--playground") cli.playgroundOverride = a[++i];
    else if (t === "--auto") cli.auto = true;
    else if (t === "--keep") cli.keep = true;
    else if (t === "--from") cli.fromStep = Number(a[++i]);
    else if (t === "--to") cli.toStep = Number(a[++i]);
    else if (t === "--step") cli.onlyStep = Number(a[++i]);
    else if (t === "--claude") cli.oneShot = { kind: "claude", arg: a[++i] };
    else if (t === "--opencode") cli.oneShot = { kind: "opencode", arg: a[++i] };
    else if (t === "--ssh") cli.oneShot = { kind: "ssh" };
    else if (t === "--list") cli.oneShot = { kind: "list" };
    else if (t === "-h" || t === "--help") { printHelp(); process.exit(0); }
    else if (!t.startsWith("-") && !cli.tutorialPath) cli.tutorialPath = t;
    else { console.error(kleur.red(`unknown arg: ${t}`)); process.exit(2); }
  }
  return cli;
}

function printHelp() {
  console.log(`tutorial — interactive iximiuz Labs tutorial runner

USAGE
  tutorial <tutorial-path> [--remote|--shell|--sandbox <kind>]
                           [--playground <name>] [--auto] [--keep]
                           [--from N] [--to N] [--step N]
  tutorial --claude "<prompt>"      run a one-shot claude prompt
  tutorial --opencode "<prompt>"    run a one-shot opencode prompt
  tutorial --ssh                    interactive ssh into the active playground
  tutorial --list                   list available tutorials

SANDBOXES
  just-bash (default)  virtual bash via bash-tool + just-bash (safe, in-memory)
  shell                real local shell via /bin/bash
  remote               labctl playground (requires \`labctl auth login\`)

FENCE LANGUAGES IN TUTORIAL MARKDOWN
  bash | sh    execute in the active sandbox
  ssh          force remote execution via labctl ssh (errors without --remote)
  claude       spawn \`claude -p "<body>"\`
  opencode     spawn \`opencode run "<body>"\`
  verify       run body; print ✓/✗ based on exit code; never aborts the walk
`);
}

function parseTutorial(path: string): ParsedTutorial {
  const raw = readFileSync(path, "utf8");
  const { data, content } = matter(raw);
  const lines = content.split("\n");
  const steps: Step[] = [];
  const prose: string[] = [];
  let i = 0;
  let buf: string[] = [];
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(/^```(\S*)\s*$/);
    if (m) {
      const lang = (m[1] || "text").toLowerCase();
      const start = i + 1;
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        body.push(lines[i]);
        i++;
      }
      prose.push(buf.join("\n"));
      buf = [];
      steps.push({ lang, body: body.join("\n"), startLine: start });
      i++;
      continue;
    }
    buf.push(line);
    i++;
  }
  prose.push(buf.join("\n"));
  return {
    path,
    title: (data.title as string) ?? basename(path),
    playgroundName: data?.playground?.name,
    prose,
    steps,
  };
}

interface SandboxRunner {
  kind: SandboxKind;
  run(cmd: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  close(): Promise<void>;
  playgroundId?: string;
}

async function makeJustBash(): Promise<SandboxRunner> {
  const bash = new Bash({ cwd: "/workspace" });
  const { sandbox } = await createBashTool({ sandbox: bash });
  return {
    kind: "just-bash",
    async run(cmd) {
      const r = await sandbox.executeCommand(cmd);
      return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
    },
    async close() {},
  };
}

function makeShell(): SandboxRunner {
  return {
    kind: "shell",
    async run(cmd) {
      const r = spawnSync("bash", ["-lc", cmd], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.status ?? 1 };
    },
    async close() {},
  };
}

function labctlAvailable(): boolean {
  return spawnSync("labctl", ["--version"], { stdio: "ignore" }).status === 0;
}

async function makeRemote(playgroundName: string, keep: boolean): Promise<SandboxRunner> {
  if (!labctlAvailable()) throw new Error("labctl not on PATH. Install: curl -sf https://labs.iximiuz.com/cli/install.sh | sh");
  const auth = spawnSync("labctl", ["auth", "whoami"], { encoding: "utf8" });
  if (auth.status !== 0 || /not logged in/i.test(auth.stdout + auth.stderr)) {
    throw new Error("not authenticated with iximiuz Labs. Run: labctl auth login");
  }
  console.log(kleur.dim(`→ labctl playground start ${playgroundName} -q`));
  const start = spawnSync("labctl", ["playground", "start", playgroundName, "--quiet", "--skip-wait-init"], { encoding: "utf8" });
  if (start.status !== 0) throw new Error(`failed to start playground: ${start.stderr}`);
  const id = start.stdout.trim();
  console.log(kleur.green(`✓ playground id: ${id}`));
  saveState({ playgroundId: id, playgroundName });
  return {
    kind: "remote",
    playgroundId: id,
    async run(cmd) {
      const r = spawnSync("labctl", ["ssh", id, "--", "bash", "-lc", cmd], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.status ?? 1 };
    },
    async close() {
      if (keep) { console.log(kleur.yellow(`playground kept alive: labctl ssh ${id}`)); return; }
      console.log(kleur.dim(`→ labctl playground stop ${id}`));
      spawnSync("labctl", ["playground", "stop", id], { stdio: "inherit" });
      clearState();
    },
  };
}

function saveState(s: { playgroundId: string; playgroundName: string }) {
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}
function loadState(): { playgroundId: string; playgroundName: string } | null {
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch { return null; }
}
function clearState() { try { spawnSync("rm", ["-f", STATE_FILE]); } catch {} }

function dispatchSubCli(name: "claude" | "opencode", prompt: string): number {
  const which = spawnSync("which", [name], { encoding: "utf8" });
  if (which.status !== 0) {
    console.log(kleur.yellow(`! ${name} not on PATH — skipping. Install to enable this fence.`));
    return 0;
  }
  const args = name === "claude" ? ["-p", prompt] : ["run", prompt];
  const opts: SpawnSyncOptions = { stdio: "inherit" };
  return spawnSync(name, args, opts).status ?? 1;
}

async function execStep(step: Step, runner: SandboxRunner, remoteAvailable: boolean) {
  const lang = step.lang;
  console.log(kleur.cyan(`\n[${lang}]`));
  console.log(kleur.dim(step.body.replace(/^/gm, "  ")));
  if (lang === "claude" || lang === "opencode") {
    const code = dispatchSubCli(lang, step.body);
    console.log(code === 0 ? kleur.green(`✓ ${lang} ok`) : kleur.red(`✗ ${lang} exit ${code}`));
    return code;
  }
  if (lang === "ssh") {
    if (!remoteAvailable) {
      console.log(kleur.yellow("! ssh block requires --remote; skipping."));
      return 0;
    }
    const r = await runner.run(step.body);
    if (r.stdout) console.log(r.stdout.trimEnd());
    if (r.stderr) console.error(kleur.red(r.stderr.trimEnd()));
    console.log(r.exitCode === 0 ? kleur.green("✓") : kleur.red(`✗ exit ${r.exitCode}`));
    return r.exitCode;
  }
  if (lang === "verify") {
    const r = await runner.run(step.body);
    if (r.stdout) console.log(r.stdout.trimEnd());
    if (r.stderr) console.error(kleur.red(r.stderr.trimEnd()));
    console.log(r.exitCode === 0 ? kleur.green("✓ verify passed") : kleur.red(`✗ verify failed (exit ${r.exitCode})`));
    return 0;
  }
  if (lang === "bash" || lang === "sh" || lang === "shell") {
    const r = await runner.run(step.body);
    if (r.stdout) console.log(r.stdout.trimEnd());
    if (r.stderr) console.error(kleur.red(r.stderr.trimEnd()));
    console.log(r.exitCode === 0 ? kleur.green("✓") : kleur.red(`✗ exit ${r.exitCode}`));
    return r.exitCode;
  }
  console.log(kleur.dim(`(doc-only block; lang=${lang} not executed)`));
  return 0;
}

async function prompt(rl: ReturnType<typeof createInterface>, q: string): Promise<string> {
  return (await rl.question(q)).trim().toLowerCase();
}

async function walk(tut: ParsedTutorial, runner: SandboxRunner, cli: Cli) {
  const rl = cli.auto ? null : createInterface({ input: stdin, output: stdout });
  const remoteAvailable = runner.kind === "remote";
  console.log(kleur.bold().magenta(`\n━━ ${tut.title} ━━`));
  for (let n = 0; n < tut.steps.length; n++) {
    const stepNum = n + 1;
    if (cli.onlyStep != null && stepNum !== cli.onlyStep) continue;
    if (stepNum < cli.fromStep || stepNum > cli.toStep) continue;
    const proseBefore = tut.prose[n]?.trim();
    if (proseBefore) console.log("\n" + proseBefore);
    console.log(kleur.bold(`\n── step ${stepNum}/${tut.steps.length} ──`));
    if (rl) {
      const ans = await prompt(rl, kleur.yellow("[Enter] run  [s] skip  [q] quit > "));
      if (ans === "q") break;
      if (ans === "s") { console.log(kleur.dim("skipped")); continue; }
    }
    const code = await execStep(tut.steps[n], runner, remoteAvailable);
    if (code !== 0 && tut.steps[n].lang !== "verify" && rl) {
      const cont = await prompt(rl, kleur.yellow("step failed. [c] continue  [q] quit > "));
      if (cont === "q") break;
    }
  }
  rl?.close();
}

function listTutorials(repoRoot: string) {
  const roots = [join(repoRoot, "content-samples"), join(repoRoot, "tutorials")];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    console.log(kleur.bold(root));
    for (const entry of readdirSync(root)) {
      const p = join(root, entry, "index.md");
      if (existsSync(p)) {
        try {
          const fm = matter(readFileSync(p, "utf8")).data;
          if (fm.kind === "tutorial") console.log(`  ${entry}  —  ${fm.title ?? ""}`);
        } catch {}
      }
    }
  }
}

async function main() {
  const cli = parseArgs(process.argv);

  if (cli.oneShot?.kind === "list") {
    const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "../../..");
    listTutorials(repoRoot);
    return;
  }

  if (cli.oneShot?.kind === "claude" || cli.oneShot?.kind === "opencode") {
    if (!cli.oneShot.arg) { console.error("missing prompt"); process.exit(2); }
    process.exit(dispatchSubCli(cli.oneShot.kind, cli.oneShot.arg));
  }

  if (cli.oneShot?.kind === "ssh") {
    const st = loadState();
    if (!st) { console.error(kleur.red("no active playground (start with --remote first)")); process.exit(1); }
    console.log(kleur.dim(`→ labctl ssh ${st.playgroundId}`));
    process.exit(spawnSync("labctl", ["ssh", st.playgroundId], { stdio: "inherit" }).status ?? 0);
  }

  if (!cli.tutorialPath) { printHelp(); process.exit(2); }
  if (!existsSync(cli.tutorialPath)) { console.error(kleur.red(`not found: ${cli.tutorialPath}`)); process.exit(2); }
  const tut = parseTutorial(cli.tutorialPath);
  const pgName = cli.playgroundOverride ?? tut.playgroundName ?? "ubuntu-24-04";

  let runner: SandboxRunner;
  if (cli.sandboxKind === "remote") runner = await makeRemote(pgName, cli.keep);
  else if (cli.sandboxKind === "shell") runner = makeShell();
  else runner = await makeJustBash();
  console.log(kleur.dim(`sandbox: ${runner.kind}${runner.playgroundId ? ` (id=${runner.playgroundId})` : ""}`));

  try { await walk(tut, runner, cli); }
  finally { await runner.close(); }
}

main().catch((e) => { console.error(kleur.red(String(e?.stack ?? e))); process.exit(1); });
