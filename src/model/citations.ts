// Code cites the spec on a comment line of its own: `// Spec: SYN-5, SYN-6`.
// The grammar is the one the products' spec tests check: a line that starts
// with `//`, `*` or `#`, then `Spec:` and ids separated by commas, each with
// an optional `@version`.
import { splitVersion } from "./spec";

export interface Citation {
  /** The id without its version. */
  readonly id: string;
  readonly version: number | undefined;
  readonly file: string;
  readonly line: number;
  /** Where the id, its version included, starts and ends on the line. */
  readonly start: number;
  readonly end: number;
}

const CITATION = /^(\s*(?:\/\/|\*|#)\s*Spec:\s*)(.+)$/;

export function findCitations(file: string, text: string): Citation[] {
  if (!text.includes("Spec:")) return [];
  const citations: Citation[] = [];
  text.split("\n").forEach((raw, line) => {
    const m = CITATION.exec(raw.replace(/\r$/, ""));
    if (m === null) return;
    const prefix = m[1] ?? "";
    // The last line of a block comment can close it after the ids.
    const list = (m[2] ?? "").replace(/\s*\*\/\s*$/, "");
    let at = prefix.length;
    for (const piece of list.split(",")) {
      const ref = piece.trim();
      if (ref !== "") {
        const start = at + piece.length - piece.trimStart().length;
        const [id, version] = splitVersion(ref);
        citations.push({ id, version, file, line, start, end: start + ref.length });
      }
      at += piece.length + 1;
    }
  });
  return citations;
}
