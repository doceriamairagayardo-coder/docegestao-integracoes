/** Deixa só os dígitos e põe o 55 do Brasil quando faltar. */
export function normalizaTelefone(t: string): string {
  let d = (t || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d;
}

/**
 * No Brasil o WhatsApp às vezes identifica o celular sem o 9 da frente
 * (55 47 8xxx-xxxx em vez de 55 47 98xxx-xxxx). Devolve as duas formas.
 */
export function variantesTelefone(t: string): string[] {
  const d = normalizaTelefone(t);
  const v = new Set([d]);
  if (d.startsWith('55') && d.length === 13 && d[4] === '9') v.add(d.slice(0, 4) + d.slice(5));
  if (d.startsWith('55') && d.length === 12 && /[6-9]/.test(d[4])) v.add(d.slice(0, 4) + '9' + d.slice(4));
  return [...v];
}
