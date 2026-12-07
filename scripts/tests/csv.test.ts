import assert from 'node:assert/strict';
import { parseSemicolonCsv } from '../csv';

const basic = parseSemicolonCsv(
  '\ufeffNome;Capacidade;Característica\r\nSala A;30;BYOD\r\nSala B;40;Normal\r\n',
);
assert.equal(basic.length, 2);
assert.equal(basic[0]['Nome'], 'Sala A');
assert.equal(basic[1]['Capacidade'], '40');

const quoted = parseSemicolonCsv(
  'Nome;Pedido\nSala A;"BYOD; projetor"\nSala B;"Aspas ""duplas"""\n',
);
assert.equal(quoted[0]['Pedido'], 'BYOD; projetor');
assert.equal(quoted[1]['Pedido'], 'Aspas "duplas"');

const multiline = parseSemicolonCsv(
  'Nome;Observação\nSala A;"Primeira linha\nSegunda linha"\n',
);
assert.equal(multiline[0]['Observação'], 'Primeira linha\nSegunda linha');

assert.throws(
  () => parseSemicolonCsv('Nome;Pedido\nSala A;"sem fecho\n'),
  /aspas por fechar/,
);
assert.throws(
  () => parseSemicolonCsv('Nome;Nome\nSala A;Sala B\n'),
  /nomes de colunas repetidos/,
);

process.stdout.write('CSV parser tests passed.\n');
