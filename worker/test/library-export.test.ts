import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync } from "fflate";
import { createLibraryExport } from "../src/lib/library-export.ts";

test("library export writes a CSV per content type with spreadsheet-safe cells", () => {
  const archive = createLibraryExport([
    { contentType: "book", title: 'سراج, "Book"', notes: "First line\nSecond line", rating: 0, archived: false },
    { contentType: "movie", title: "Movie", notes: null, rating: 7, archived: true },
    { contentType: "book", title: " =1+1", notes: "Another book", rating: null, archived: false },
  ]);
  assert.ok(archive);

  const files = unzipSync(archive);
  const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });
  const header = "\uFEFFcontentType,title,notes,rating,archived\r\n";
  assert.deepEqual(Object.keys(files).sort(), ["book.csv", "movie.csv"]);
  assert.equal(
    utf8.decode(files["book.csv"]),
    header + 'book,"سراج, ""Book""","First line\nSecond line",0,false\r\n' +
      "book,' =1+1,Another book,,false\r\n",
  );
  assert.equal(utf8.decode(files["movie.csv"]), header + "movie,Movie,,7,true\r\n");
});

test("an empty library has no archive", () => {
  assert.equal(createLibraryExport([]), null);
});
