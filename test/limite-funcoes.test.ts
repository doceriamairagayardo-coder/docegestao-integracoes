import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// A Vercel gratuita (Hobby) aceita no máximo 12 funções. Com 13 ou mais, TODO deploy falha (hml e produção).
// Rota nova: junte numa função existente (ex.: parâmetro na URL + rewrite no vercel.json).
const conta = (d: string): number => readdirSync(d).reduce((n, f) => {
  const p = join(d, f);
  return n + (statSync(p).isDirectory() ? conta(p) : /\.(ts|js|mjs)$/.test(f) ? 1 : 0);
}, 0);

test('no máximo 12 funções em api/ (limite da Vercel Hobby)', () => {
  assert.ok(conta('api') <= 12, `api/ tem ${conta('api')} funções; o limite é 12`);
});
