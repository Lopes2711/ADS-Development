export type CsvRecord = Record<string, string>;

/**
 * Parses a semicolon-delimited CSV, including quoted separators, escaped
 * quotation marks, CRLF and line breaks inside quoted fields.
 */
export function parseSemicolonCsv(source: string): CsvRecord[] {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let insideQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (character === '"') {
      if (insideQuotes && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        insideQuotes = !insideQuotes;
      }
      continue;
    }

    if (!insideQuotes && character === ';') {
      row.push(field.trim());
      field = '';
      continue;
    }

    if (!insideQuotes && (character === '\n' || character === '\r')) {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field.trim());
      field = '';

      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      continue;
    }

    field += character;
  }

  if (insideQuotes) {
    throw new Error('CSV inválido: existe um campo com aspas por fechar.');
  }

  row.push(field.trim());
  if (row.some((value) => value.length > 0)) rows.push(row);

  if (rows.length === 0) {
    throw new Error('O ficheiro CSV está vazio.');
  }

  const headers = rows[0].map((header) => header.trim());
  if (headers.some((header) => !header)) {
    throw new Error('O CSV contém um cabeçalho vazio.');
  }
  if (new Set(headers).size !== headers.length) {
    throw new Error('O CSV contém nomes de colunas repetidos.');
  }

  return rows.slice(1).map((values, rowIndex) => {
    if (values.length > headers.length) {
      throw new Error(
        'O registo ' + (rowIndex + 2) + ' tem mais colunas do que o cabeçalho.',
      );
    }

    return Object.fromEntries(
      headers.map((header, index) => [header, values[index] ?? '']),
    );
  });
}
