/** A place in a file, zero-based, in UTF-16 code units like VS Code. */
export interface Pos {
  readonly line: number;
  readonly character: number;
}

export interface Span {
  /** Absolute path. */
  readonly file: string;
  readonly start: Pos;
  readonly end: Pos;
}

/** Turns string offsets into lines and characters. */
export class Lines {
  private readonly starts: number[] = [0];

  constructor(text: string) {
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) this.starts.push(i + 1);
  }

  pos(offset: number): Pos {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo, character: offset - (this.starts[lo] ?? 0) };
  }

  span(file: string, offset: number, length: number): Span {
    return { file, start: this.pos(offset), end: this.pos(offset + length) };
  }
}

const before = (a: Pos, b: Pos): boolean => a.line < b.line || (a.line === b.line && a.character <= b.character);

/** Whether `pos` in `file` falls inside `span`, its ends included. */
export const within = (span: Span, file: string, pos: Pos): boolean =>
  span.file === file && before(span.start, pos) && before(pos, span.end);
