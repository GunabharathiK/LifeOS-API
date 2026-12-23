import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Keeps the server a modular monolith. A failure here names the file and the import to fix. */
const src = fileURLToPath(new URL('../../src', import.meta.url));
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const rel = (file) => path.relative(src, file).replaceAll('\\', '/');
const links = walk(src).flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)].map(([, to]) => ({ from: rel(file), to: rel(path.resolve(path.dirname(file), to)) })));
const layer = (file) => file.split('/')[0];
const moduleOf = (file) => (layer(file) === 'modules' ? file.split('/')[1] : null);
const crossing = links.filter((l) => moduleOf(l.from) && moduleOf(l.to) && moduleOf(l.from) !== moduleOf(l.to));
const show = (list) => list.map((l) => `${l.from} -> ${l.to}`);

describe('modular monolith', () => {
  it('points dependencies one way: server, app, modules, shared, config', () => {
    const order = ['server.js', 'app', 'modules', 'shared', 'config'];
    expect(links.length).toBeGreaterThan(100);
    expect(show(links.filter((l) => order.indexOf(layer(l.to)) < order.indexOf(layer(l.from))))).toEqual([]);
  });
  it("lets modules use each other only through index.js", () => {
    expect(show(crossing.filter((l) => l.to !== `modules/${moduleOf(l.to)}/index.js`))).toEqual([]);
  });
  it('lets the app layer use only index.js and module.js', () => {
    expect(show(links.filter((l) => !moduleOf(l.from) && moduleOf(l.to) && !/^modules\/\w+\/(index|module)\.js$/.test(l.to)))).toEqual([]);
  });
  it('has no circular dependencies between modules', () => {
    const deps = {};
    for (const l of crossing) (deps[moduleOf(l.from)] ??= new Set()).add(moduleOf(l.to));
    const visit = (m, trail) => { if (trail.includes(m)) return [[...trail, m].join(' -> ')]; return [...(deps[m] ?? [])].flatMap((d) => visit(d, [...trail, m])); };
    expect([...new Set(Object.keys(deps).flatMap((m) => visit(m, [])))]).toEqual([]);
  });
  it('gives every module the same entry files, and registers it', async () => {
    const { modules } = await import('../../src/app/modules.js');
    const folders = fs.readdirSync(path.join(src, 'modules'));
    for (const m of folders) for (const f of ['module.js', 'routes.js']) expect(fs.existsSync(path.join(src, 'modules', m, f)), `${m}/${f}`).toBe(true);
    expect([...modules.map((m) => m.name), 'auth'].sort()).toEqual([...folders].sort());
  });
});
