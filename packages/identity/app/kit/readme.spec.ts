import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import * as challenge from "./challenge";
import * as config from "./config";
import * as errors from "./errors";
import * as nuxt from "./nuxt";
import * as permissions from "./permissions";
import * as session from "./session";
import * as transport from "./transport";

// The README's block table, held against the barrels (K8, #21): an export that is not in the table
// does not ship, and a row for an export that is not there is a lie. Runtime exports are compared
// by name; types are compared by the names each barrel's `export type { ... }` lists.
const kitDir = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(resolve(kitDir, "../../README.md"), "utf8");

const barrels = { session, permissions, transport, challenge, errors, config, nuxt } as const;
type BarrelName = keyof typeof barrels;

/** The text under `### The block table`, up to the next `##` heading. */
function tableSection(): string {
  const start = readme.indexOf("### The block table");
  expect(start, "the README has a `### The block table` section").toBeGreaterThan(-1);
  const rest = readme.slice(start + 1);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

function cellsOf(line: string): string[] {
  return line
    .replace(/\\\|/g, "\u0000")
    .split("|")
    .slice(1, -1)
    .map(cell => cell.replace(/\u0000/g, "|").trim());
}

const tickedName = /^`(\w+)`$/;

interface Row { name: string, barrel: string, needs: string, returns: string, why: string }

const lines = tableSection().split("\n").filter(line => line.startsWith("|"));
const blockRows: Row[] = lines
  .map(cellsOf)
  .filter(cells => cells.length === 5 && tickedName.test(cells[0]!) && tickedName.test(cells[1]!))
  .map(([name, barrel, needs, returns, why]) => ({
    name: tickedName.exec(name!)![1]!,
    barrel: tickedName.exec(barrel!)![1]!,
    needs: needs!,
    returns: returns!,
    why: why!,
  }));
const typeRows = lines
  .map(cellsOf)
  .filter(cells => cells.length === 2 && tickedName.test(cells[0]!) && cells[1]!.startsWith("`"))
  .map(([barrel, types]) => ({
    barrel: tickedName.exec(barrel!)![1]!,
    types: [...types!.matchAll(/`(\w+)`/g)].map(match => match[1]!),
  }));

/** The names a barrel exports as `export type { A, B } from "..."`, read from its source. */
function typeExportsOf(barrel: string): string[] {
  const source = readFileSync(join(kitDir, `${barrel}.ts`), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  return [...source.matchAll(/export type \{([^}]*)\}/g)]
    .flatMap(match => match[1]!.split(",").map(name => name.trim()).filter(Boolean));
}

describe("the README block table", () => {
  it("has rows to read (the comparison is not vacuous)", () => {
    expect(blockRows.length).toBeGreaterThan(50);
    expect(typeRows.length).toBe(Object.keys(barrels).length);
  });

  it("names only the seven barrels", () => {
    expect([...new Set(blockRows.map(row => row.barrel))].sort()).toEqual(Object.keys(barrels).sort());
  });

  it("answers needs, returns and why for every row", () => {
    for (const row of blockRows) {
      expect(row.needs, `${row.name}: needs`).not.toBe("");
      expect(row.returns, `${row.name}: returns`).not.toBe("");
      expect(row.why.length, `${row.name}: why`).toBeGreaterThan(20);
    }
  });

  it("lists no export twice", () => {
    const names = blockRows.map(row => row.name);

    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });

  it.each(Object.keys(barrels) as BarrelName[])("%s: the rows are exactly the barrel's runtime exports", (barrel) => {
    const documented = blockRows.filter(row => row.barrel === barrel).map(row => row.name).sort();

    expect(documented).toEqual(Object.keys(barrels[barrel]).sort());
  });

  it.each(Object.keys(barrels) as BarrelName[])("%s: the type table is exactly the barrel's type exports", (barrel) => {
    const documented = typeRows.find(row => row.barrel === barrel)?.types.sort();

    expect(documented).toEqual(typeExportsOf(barrel).sort());
  });
});

describe("the README's TypeScript snippets", () => {
  // A full typecheck would need a fixture for every placeholder (`fetchMeSomehow`, `myApi`, ...), so
  // this checks what needs none: every ```ts block must parse. A block that is deliberately not
  // valid TypeScript is marked by `<!-- fragment -->` on the line before its fence.
  const blocks = [...readme.matchAll(/(<!-- fragment -->\n)?```ts\n([\s\S]*?)```/g)]
    .filter(match => match[1] === undefined)
    .map(match => match[2]!);

  it("has snippets to read", () => {
    expect(blocks.length).toBeGreaterThan(15);
  });

  it("every one is syntactically valid TypeScript", () => {
    for (const code of blocks) {
      const result = ts.transpileModule(code, {
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
      });

      expect(
        (result.diagnostics ?? []).map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
        code.split("\n").slice(0, 3).join(" | "),
      ).toEqual([]);
    }
  });
});

describe("the README's plugin snippets", () => {
  const snippets = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)]
    .map(match => match[1]!)
    .filter(code => code.includes("defineNuxtPlugin({"));

  it("has plugin snippets to read", () => {
    expect(snippets.length).toBeGreaterThanOrEqual(6);
  });

  it("every one writes `enforce: \"pre\"` and `parallel: true` as literals", () => {
    for (const code of snippets) {
      expect(code, code.split("\n").find(line => line.includes("name:"))).toMatch(/enforce: "pre"/);
      expect(code).toMatch(/parallel: true/);
    }
  });
});
