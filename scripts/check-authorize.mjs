#!/usr/bin/env node
// SEC-02 guard — "authorize() in every Server Action" (ADR-0003 §4,
// docs/engineering/plans/M1-step2-plan.md §4.4/§4.5).
//
// Lists, with the TypeScript compiler API:
//   - every exported function of every file whose first statement is "use server",
//   - every inline function whose body starts with "use server",
//   - every exported handler of every route.ts under src/app/(app),
// and for each one finds the authorize(...) / authorizeOrRedirect(...) call
// (directly, or in a same-file helper it calls) and its capability literal.
// The result is compared with scripts/authz-expected.json — the §4.5 map is the
// test oracle. Also flags authorizeOrRedirect() inside a try block (a
// try/catch can swallow Next's redirect).
//
// Mode: CI runs it with --strict since the end of SEC-02 phase E (blocking).
// Without --strict it is report-only (always exits 0, even if the
// script itself fails — it then prints a warning). `--strict` (or
// AUTHZ_GUARD_STRICT=1) exits 1 on any finding or internal error; phase E turns
// that on in CI.
//
// Usage: node scripts/check-authorize.mjs [--strict] [--json]
import { readFileSync, readdirSync, statSync, appendFileSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const STRICT = process.argv.includes("--strict") || process.env.AUTHZ_GUARD_STRICT === "1";
const AS_JSON = process.argv.includes("--json");
const GUARDS = new Set(["authorize", "authorizeOrRedirect"]);

function rel(p) {
  return relative(ROOT, p).split(sep).join("/");
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

function hasUseServer(body, ts) {
  const first = body?.statements?.[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server";
}

function fnName(node, ts) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  const p = node.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) return p.name.text;
  return "<anonymous>";
}

function isFunctionLike(n, ts) {
  return ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);
}

function analyseFile(ts, file) {
  const text = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const fileUseServer = hasUseServer(sf, ts);
  const r = rel(file);
  const isRoute = /^src\/app\/\(app\)\/.*\/route\.ts$/.test(r);

  // Top-level functions by name (for following same-file helpers).
  const topLevel = new Map();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) topLevel.set(st.name.text, st);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
          topLevel.set(d.name.text, d.initializer);
        }
      }
    }
  }

  const entries = [];
  const isExported = (st) => !!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

  if (fileUseServer || isRoute) {
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.name && isExported(st)) entries.push({ name: st.name.text, node: st, kind: isRoute ? "route" : "action" });
      if (ts.isVariableStatement(st) && isExported(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
            entries.push({ name: d.name.text, node: d.initializer, kind: isRoute ? "route" : "action" });
          }
        }
      }
    }
  }
  // Inline "use server" functions (anywhere in the file, e.g. in a page).
  const visit = (n) => {
    if (isFunctionLike(n, ts) && n.body && ts.isBlock(n.body) && hasUseServer(n.body, ts)) {
      entries.push({ name: fnName(n, ts), node: n, kind: "inline" });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  const capOf = (call) => {
    const a = call.arguments[0];
    if (!a) return null;
    if (ts.isStringLiteralLike(a)) return [a.text];
    if (ts.isArrayLiteralExpression(a) && a.elements.every((e) => ts.isStringLiteralLike(e))) return a.elements.map((e) => e.text);
    return ["<dynamic>"];
  };

  const insideTry = (node, stopAt) => {
    let cur = node;
    while (cur && cur !== stopAt) {
      const p = cur.parent;
      if (p && ts.isTryStatement(p) && p.tryBlock === cur) return true;
      cur = p;
    }
    return false;
  };

  const guardsIn = (fnNode, seen = new Set()) => {
    const found = [];
    const walkNode = (n) => {
      // Do not descend into nested function bodies other than the entry itself
      // (a guard inside a callback that may never run doesn't count).
      if (n !== fnNode && isFunctionLike(n, ts)) return;
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const callee = n.expression.text;
        if (GUARDS.has(callee)) {
          found.push({ fn: callee, caps: capOf(n), inTry: callee === "authorizeOrRedirect" && insideTry(n, fnNode), via: null });
        } else if (topLevel.has(callee) && !seen.has(callee)) {
          seen.add(callee);
          for (const g of guardsIn(topLevel.get(callee), seen)) found.push({ ...g, via: g.via ?? callee });
        }
      }
      ts.forEachChild(n, walkNode);
    };
    walkNode(fnNode);
    return found;
  };

  return entries.map((e) => ({ file: r, name: e.name, kind: e.kind, guards: guardsIn(e.node) }));
}

function sameCaps(a, b) {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function main() {
  let ts;
  try {
    // typescript is CommonJS; createRequire keeps this file a plain ESM script.
    ts = createRequire(import.meta.url)("typescript");
  } catch {
    throw new Error("typescript is not installed (npm ci first)");
  }

  const expectedPath = join(ROOT, "scripts", "authz-expected.json");
  const expected = existsSync(expectedPath) ? JSON.parse(readFileSync(expectedPath, "utf8")) : {};
  const expectedFiles = expected.files ?? {};

  const found = [];
  // AUTHZ_GUARD_SRC: scan another tree (used only to self-test the script on fixtures).
  const srcDir = process.env.AUTHZ_GUARD_SRC || join(ROOT, "src");
  for (const f of walk(srcDir)) found.push(...analyseFile(ts, f));

  const findings = [];
  const rows = [];
  const seenKeys = new Set();
  for (const e of found) {
    const key = `${e.file}#${e.name}`;
    seenKeys.add(key);
    const exp = expectedFiles[e.file]?.[e.name];
    const caps = e.guards.map((g) => g.caps ?? []).flat();
    const tried = e.guards.some((g) => g.inTry);
    let status;
    if (!exp) status = "UNMAPPED";
    else if (exp.remove) status = "TO_REMOVE";
    else if (exp.exempt) status = e.guards.length ? "OK (exempt, but guarded)" : "EXEMPT";
    else if (e.guards.length === 0) status = "MISSING";
    else if (!e.guards.some((g) => sameCaps(g.caps ?? [], [].concat(exp.guard)))) status = "MISMATCH";
    else status = "OK";
    if (tried) status += " +TRY_WRAPPED";
    rows.push({ ...e, caps, expected: exp?.remove ? `remove: ${exp.remove}` : exp?.exempt ? `exempt: ${exp.exempt}` : exp ? [].concat(exp.guard).join("|") : "-", status });
    if (!status.startsWith("OK") && status !== "EXEMPT") findings.push({ key, status });
    else if (tried) findings.push({ key, status });
  }
  for (const [file, fns] of Object.entries(expectedFiles)) {
    for (const name of Object.keys(fns)) {
      const key = `${file}#${name}`;
      if (!seenKeys.has(key)) {
        rows.push({ file, name, kind: "-", guards: [], caps: [], expected: fns[name].exempt ? "exempt" : fns[name].remove ? "remove" : [].concat(fns[name].guard).join("|"), status: fns[name].remove ? "OK (removed)" : "STALE (in map, not in code)" });
        if (!fns[name].remove) findings.push({ key, status: "STALE" });
      }
    }
  }

  const count = (s) => rows.filter((r) => r.status.startsWith(s)).length;
  const summary = {
    mode: STRICT ? "strict" : "report-only",
    entries: found.length,
    files: new Set(found.map((e) => e.file)).size,
    ok: count("OK"),
    exempt: count("EXEMPT"),
    missing: count("MISSING"),
    mismatch: count("MISMATCH"),
    unmapped: count("UNMAPPED"),
    stale: count("STALE"),
    toRemove: count("TO_REMOVE"),
    tryWrapped: rows.filter((r) => r.status.includes("TRY_WRAPPED")).length,
  };

  if (AS_JSON) {
    console.log(JSON.stringify({ summary, rows: rows.map(({ guards, ...r }) => r) }, null, 2));
  } else {
    console.log(`check-authorize (${summary.mode}) — SEC-02 guard coverage`);
    let lastFile = "";
    for (const r of rows.sort((a, b) => (a.file + a.name).localeCompare(b.file + b.name))) {
      if (r.file !== lastFile) {
        console.log(`\n${r.file}`);
        lastFile = r.file;
      }
      const got = r.caps.length ? r.caps.join("|") : "(none)";
      console.log(`  ${r.status.padEnd(10)} ${r.name}  [${r.kind}]  guard=${got}  expected=${r.expected}`);
    }
    console.log(
      `\nSummary: ${summary.entries} entry points in ${summary.files} files — ok ${summary.ok}, exempt ${summary.exempt}, ` +
        `missing ${summary.missing}, mismatch ${summary.mismatch}, unmapped ${summary.unmapped}, stale ${summary.stale}, to-remove ${summary.toRemove}, try-wrapped ${summary.tryWrapped}`,
    );
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### authorize() coverage (${summary.mode})\n\n` +
        `| entry points | ok | exempt | missing | mismatch | unmapped | stale | to remove | try-wrapped |\n|---|---|---|---|---|---|---|---|---|\n` +
        `| ${summary.entries} | ${summary.ok} | ${summary.exempt} | ${summary.missing} | ${summary.mismatch} | ${summary.unmapped} | ${summary.stale} | ${summary.toRemove} | ${summary.tryWrapped} |\n\n`,
    );
  }

  if (STRICT && findings.length) {
    console.error(`\ncheck-authorize: ${findings.length} finding(s) — failing (strict mode).`);
    process.exit(1);
  }
  if (findings.length) console.log(`\ncheck-authorize: ${findings.length} finding(s) — report-only, not failing (SEC-02 phases B–E close them).`);
}


try {
  main();
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  if (STRICT) {
    console.error(`check-authorize: internal error — ${msg}`);
    process.exit(1);
  }
  console.log(`::warning::check-authorize could not run (report-only, not failing): ${msg}`);
}
