import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idLinkValido, pdfDoDoc } from '../lib/orcamento.ts';

test('id do link: só letras e números, 20 a 40', () => {
  assert.equal(idLinkValido('a'.repeat(22)), true);
  assert.equal(idLinkValido('curto'), false);
  assert.equal(idLinkValido('../../etc/passwd/aaaaaaaaaaaaa'), false);
});

test('pdfDoDoc aceita só PDF', () => {
  const b64 = Buffer.from('%PDF-1.3 teste').toString('base64');
  const r = pdfDoDoc({ pdf: 'data:application/pdf;base64,' + b64, nome: 'orcamento-12.pdf' });
  assert.ok(r);
  assert.equal(r!.nome, 'orcamento-12.pdf');
  assert.equal(pdfDoDoc({ pdf: Buffer.from('<html>').toString('base64') }), null);
  assert.equal(pdfDoDoc({ pdf: b64, nome: '../x"y' })!.nome, 'orcamento.pdf');
  assert.ok(pdfDoDoc({ pdf: 'data:application/pdf;filename=generated.pdf;base64,' + b64 }));
  assert.equal(pdfDoDoc(null), null);
});
