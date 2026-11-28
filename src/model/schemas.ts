// The JSON boundary (keel.JSN-1, keel.JSN-2): a spec file is untrusted JSON,
// parsed here and only here, through zod.
//
// The schemas are lenient on purpose. The spec format's own JSON schema, which
// every file names in `$schema`, already makes VS Code flag a file that doesn't
// fit; this model only has to read what is there. So one entry that doesn't fit
// is reported and left out, and the rest of the file still shows.
// The ESM build: the default (UMD) one requires its parts at run time, which a bundle can't follow.
import { findNodeAtLocation, getNodeValue, parseTree, printParseErrorCode, type Node, type ParseError } from "jsonc-parser/lib/esm/main.js";
import { z } from "zod";

// No code generated with eval: the webview's content policy forbids it, and in
// the extension host the check for it touches `navigator`, which VS Code warns about.
z.config({ jitless: true });

const Ref = z.string().min(1);
const Refs = z.array(Ref);
const Level = z.enum(["must", "should", "may"]);
const Scalar = z.union([z.string(), z.number(), z.array(z.string())]);

export const Deprecation = z.object({
  reason: z.string(),
  replacedBy: Refs.optional(),
  date: z.string().optional(),
});

export const Story = z.object({
  id: z.string().min(1),
  as: z.string(),
  want: z.string(),
  soThat: z.string().optional(),
  requirements: Refs.optional(),
  related: Refs.optional(),
  deprecation: Deprecation.optional(),
});

export const Requirement = z.object({
  id: z.string().min(1),
  text: z.string(),
  level: Level.optional(),
  version: z.number().int().min(1).optional(),
  history: z
    .array(
      z.object({
        version: z.number().int(),
        text: z.string(),
        level: Level.optional(),
        reason: z.string().optional(),
        date: z.string().optional(),
      }),
    )
    .optional(),
  related: Refs.optional(),
  deprecation: Deprecation.optional(),
});

export const Value = z.object({
  id: z.string().min(1),
  type: z.string(),
  value: Scalar,
  dark: z.string().optional(),
  unit: z.string().optional(),
  description: z.string().optional(),
  related: Refs.optional(),
  deprecation: Deprecation.optional(),
  history: z
    .array(
      z.object({
        value: Scalar,
        dark: z.string().optional(),
        reason: z.string().optional(),
        date: z.string().optional(),
      }),
    )
    .optional(),
});

export const Figure = z.object({ src: z.string().min(1), alt: z.string().optional(), caption: z.string().optional() });

export const Shared = z.object({ id: z.string().min(1), logo: z.string().min(1).optional() });

export const Import = z.object({
  id: z.string().min(1),
  at: z.string().min(1),
  from: z.string().optional(),
  commit: z.string().optional(),
  tree: z.string().optional(),
  order: z.number().optional(),
  values: z
    .array(z.object({ id: z.string().min(1), value: Scalar, dark: z.string().optional(), reason: z.string().optional() }))
    .optional(),
  waived: z.array(z.object({ ref: z.string().min(1), reason: z.string().optional() })).optional(),
});

/**
 * What a product must already be like before a shared part is built: a
 * sentence, or the sentence as `text` with known ways to make it true. Read as
 * `{ text, ways }` either way. It has no id; nothing refers to it.
 */
export const Groundwork = z
  .union([z.string().min(1), z.strictObject({ text: z.string().min(1), ways: z.array(z.string().min(1)).min(1).optional() })], {
    error: "A groundwork item is a sentence, or { \"text\": a sentence, \"ways\": known ways to make it true }.",
  })
  .transform((g) => (typeof g === "string" ? { text: g, ways: [] } : { text: g.text, ways: g.ways ?? [] }));

export type Level = z.infer<typeof Level>;
export type Scalar = z.infer<typeof Scalar>;
export type Deprecation = z.infer<typeof Deprecation>;
export type Story = z.infer<typeof Story>;
export type Requirement = z.infer<typeof Requirement>;
export type Value = z.infer<typeof Value>;
export type Figure = z.infer<typeof Figure>;
export type Shared = z.infer<typeof Shared>;
export type Import = z.infer<typeof Import>;
export type Groundwork = z.infer<typeof Groundwork>;

export type JsonPath = (string | number)[];

/** Something wrong in a file: at `path`, or at `offset` for a syntax error. */
export interface Issue {
  readonly path: JsonPath;
  readonly message: string;
  readonly offset?: number;
  readonly length?: number;
}

/** An entry of a list in the file, with its index there. */
export interface Listed<T> {
  readonly index: number;
  readonly value: T;
}

/** What one item file says. */
export interface ItemDoc {
  readonly title: string | undefined;
  readonly summary: string | undefined;
  readonly description: string | undefined;
  readonly order: number | undefined;
  readonly deprecation: Deprecation | undefined;
  readonly shared: Shared | undefined;
  readonly related: readonly string[];
  readonly figures: readonly Listed<Figure>[];
  readonly stories: readonly Listed<Story>[];
  readonly requirements: readonly Listed<Requirement>[];
  readonly values: readonly Listed<Value>[];
  readonly imports: readonly Listed<Import>[];
  /** Undefined when the file doesn't list it, so that listing it where it doesn't belong can be told apart from not listing it. */
  readonly groundwork: readonly Listed<Groundwork>[] | undefined;
}

export interface ParsedFile {
  readonly doc: ItemDoc;
  readonly issues: readonly Issue[];
  readonly tree: Node | undefined;
}

const Obj = z.record(z.string(), z.unknown());
const List = z.array(z.unknown());

const issuesOf = (base: JsonPath, error: z.ZodError): Issue[] =>
  error.issues.map((issue) => ({
    path: [...base, ...issue.path.flatMap((key) => (typeof key === "symbol" ? [] : [key]))],
    message: issue.message,
  }));

export function parseItemFile(text: string): ParsedFile {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  const issues: Issue[] = errors.map((e) => ({
    path: [],
    message: `Not valid JSON: ${printParseErrorCode(e.error)}.`,
    offset: e.offset,
    length: e.length,
  }));
  const value: unknown = tree === undefined ? undefined : getNodeValue(tree);
  const object = Obj.safeParse(value);
  const raw = object.success ? object.data : {};
  if (!object.success && errors.length === 0) issues.push({ path: [], message: "An item is a JSON object." });

  const field = <T>(key: string, schema: z.ZodType<T>): T | undefined => {
    if (raw[key] === undefined) return undefined;
    const parsed = schema.safeParse(raw[key]);
    if (parsed.success) return parsed.data;
    issues.push(...issuesOf([key], parsed.error));
    return undefined;
  };
  const list = <T>(key: string, schema: z.ZodType<T>): Listed<T>[] => {
    if (raw[key] === undefined) return [];
    const array = List.safeParse(raw[key]);
    if (!array.success) {
      issues.push({ path: [key], message: `${key} is a list.` });
      return [];
    }
    return array.data.flatMap((entry, index) => {
      const parsed = schema.safeParse(entry);
      if (parsed.success) return [{ index, value: parsed.data }];
      issues.push(...issuesOf([key, index], parsed.error));
      return [];
    });
  };

  const groundwork = raw.groundwork === undefined ? undefined : list("groundwork", Groundwork);
  if (Array.isArray(raw.groundwork) && raw.groundwork.length === 0) {
    issues.push({ path: ["groundwork"], message: "groundwork lists at least one item; leave it out when there is none." });
  }

  const title = field("title", z.string().min(1));
  if (title === undefined && object.success) issues.push({ path: [], message: "An item has a title." });
  return {
    tree,
    issues,
    doc: {
      title,
      summary: field("summary", z.string()),
      description: field("description", z.string()),
      order: field("order", z.number()),
      deprecation: field("deprecation", Deprecation),
      shared: field("shared", Shared),
      related: field("related", Refs) ?? [],
      figures: list("figures", Figure),
      stories: list("stories", Story),
      requirements: list("requirements", Requirement),
      values: list("values", Value),
      imports: list("imports", Import),
      groundwork,
    },
  };
}

/**
 * Where `path` is in the file: the nearest node that is there, and for a
 * string its text without the quotes.
 */
export function locate(tree: Node | undefined, path: JsonPath): { offset: number; length: number } {
  if (tree === undefined) return { offset: 0, length: 0 };
  for (let n = path.length; n >= 0; n--) {
    const node = findNodeAtLocation(tree, path.slice(0, n));
    if (node === undefined) continue;
    // A whole object or list is too much to underline: point at its key.
    if (node.type === "object" || node.type === "array") {
      const key = node.parent?.type === "property" ? node.parent.children?.[0] : undefined;
      if (key !== undefined) return { offset: key.offset + 1, length: Math.max(0, key.length - 2) };
      return { offset: node.offset, length: 1 };
    }
    return node.type === "string" ? { offset: node.offset + 1, length: Math.max(0, node.length - 2) } : { offset: node.offset, length: node.length };
  }
  return { offset: 0, length: 0 };
}

/** The whole node at `path`, or the start of the file when it isn't there. */
export function extent(tree: Node | undefined, path: JsonPath): { offset: number; length: number } {
  const node = tree === undefined ? undefined : findNodeAtLocation(tree, path);
  return node === undefined ? { offset: 0, length: 0 } : { offset: node.offset, length: node.length };
}
