import { decodeCsv, isLegacyExcel, parseCsv, type Cell } from '@/features/invitations/lib/guest-import';

/**
 * A guest list file → its first sheet as text: a header row and the rows under it (the agent maps the
 * columns itself). .xlsx through read-excel-file, CSV decoded like the guests screen does (UTF-8 or
 * Excel's Hebrew Windows-1255). The old binary .xls can't be read.
 */
export async function readTable(file: File): Promise<{ headers: string[]; rows: string[][] }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isLegacyExcel(bytes)) throw new Error('old_excel');
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  let sheet: Cell[][];
  if (!zip && (/\.(csv|txt|tsv)$/i.test(file.name) || file.type === 'text/csv'))
    sheet = parseCsv(decodeCsv(bytes));
  else {
    const { readSheet } = await import('read-excel-file/universal');
    sheet = (await readSheet(file)) as Cell[][];
  }
  return tableOf(sheet);
}

const text = (c: Cell): string =>
  c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim().slice(0, 500);

/** The first non-empty row is the header; empty rows go; at most 60 columns and 5000 rows. */
export function tableOf(sheet: readonly (readonly Cell[])[]): { headers: string[]; rows: string[][] } {
  const rows = sheet.map((r) => r.slice(0, 60).map(text)).filter((r) => r.some(Boolean));
  const [head, ...body] = rows;
  if (!head) return { headers: [], rows: [] };
  const width = Math.max(head.length, ...body.map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => head[i] || `עמודה ${i + 1}`);
  return {
    headers,
    rows: body.slice(0, 5000).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')),
  };
}
