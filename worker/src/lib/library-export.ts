import { strToU8, zipSync, type Zippable } from "fflate";

type CsvValue = string | number | boolean | null;
type ExportRow = Record<string, CsvValue> & { contentType: string };

function csvCell(value: CsvValue | undefined): string {
  const text = String(value ?? "");
  // Keep spreadsheet apps from interpreting imported text as a formula.
  const safeText = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@\-＝＋＠－])/u.test(text)
    ? `'${text}`
    : text;

  return /[",\r\n]/.test(safeText) ? `"${safeText.replaceAll('"', '""')}"` : safeText;
}

export function createLibraryExport(rows: readonly ExportRow[]) {
  const first = rows[0];
  if (!first) return null;

  const columns = Object.keys(first);
  const header = columns.map(csvCell).join(",");
  const rowsByType = Map.groupBy(rows, (row) => row.contentType);
  const files: Zippable = {};

  for (const [type, typeRows] of rowsByType) {
    const lines = typeRows.map((row) => columns.map((column) => csvCell(row[column])).join(","));
    // A UTF-8 BOM lets Excel recognize non-ASCII titles and notes on open.
    files[`${encodeURIComponent(type)}.csv`] = strToU8(`\uFEFF${header}\r\n${lines.join("\r\n")}\r\n`);
  }

  return zipSync(files);
}
