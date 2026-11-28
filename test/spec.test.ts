import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { findCitations } from "../src/model/citations";
import { deprecationOf, loadSpec, refsTo, waiverOf, type Spec } from "../src/model/spec";

const DIR = "/work/.spec";

/** A spec from JSON written inline; `extra` are other files that exist. */
function spec(files: Record<string, unknown>, extra: string[] = []): Spec {
  const list = Object.entries(files).map(([path, json]) => ({
    path: join(DIR, path),
    text: typeof json === "string" ? json : JSON.stringify(json, null, 2),
  }));
  const present = new Set([...list.map((f) => f.path), ...extra.map((p) => join(DIR, p))]);
  return loadSpec(DIR, list, (path) => present.has(path));
}

const messages = (s: Spec): string[] => s.problems.map((p) => p.message);

const product = {
  "index.json": {
    title: "Product",
    stories: [{ id: "US-1", as: "a user", want: "sync", requirements: ["#APP-1", "#sync.SYN-1"] }],
    imports: [
      {
        id: "sync",
        at: "sync",
        order: 1,
        values: [{ id: "sync.lifetime", value: "5min", reason: "Shorter is safer." }],
        waived: [
          { ref: "#sync.SYN-2", reason: "No Android app." },
          { ref: "sync/snapshots", reason: "Own backups." },
        ],
      },
    ],
  },
  "app.json": {
    title: "App",
    order: 2,
    requirements: [{ id: "APP-1", text: "It starts.", related: ["#sync.SYN-1", "sync/snapshots"] }],
  },
  "sync/index.json": {
    title: "Sync",
    shared: { id: "sync", logo: "sync/logo.png" },
    requirements: [
      { id: "sync.SYN-1", text: "Devices sync." },
      { id: "sync.SYN-2", text: "On Android too." },
    ],
    values: [{ id: "sync.lifetime", type: "duration", value: "10min" }],
  },
  "sync/snapshots.json": {
    title: "Snapshots",
    requirements: [{ id: "sync.SNP-1", text: "Snapshots are kept.", related: ["#sync.SYN-1"] }],
  },
};

describe("loading", () => {
  test("a product with an imported part loads without problems", () => {
    const s = spec(product, ["sync/logo.png"]);
    expect(messages(s)).toEqual([]);
    expect(s.root.children.map((c) => c.title)).toEqual(["Sync", "App"]);
    expect(s.items.get("sync")?.children.map((c) => c.id)).toEqual(["sync/snapshots"]);
    expect(s.items.get("sync")?.logo).toBe(join(DIR, "sync/logo.png"));
    expect([...s.entries.keys()].sort()).toEqual(["APP-1", "US-1", "sync.SNP-1", "sync.SYN-1", "sync.SYN-2", "sync.lifetime"]);
  });

  test("references resolve, and lead back", () => {
    const s = spec(product, ["sync/logo.png"]);
    const syn1 = s.entries.get("sync.SYN-1");
    if (syn1 === undefined) throw new Error("missing");
    const from = refsTo(s, { kind: "entry", entry: syn1, version: undefined }).map((r) => r.fromEntry?.id);
    expect(from.sort()).toEqual(["APP-1", "US-1", "sync.SNP-1"]);
  });

  test("waivers reach an entry, and everything in a waived item", () => {
    const s = spec(product, ["sync/logo.png"]);
    const get = (id: string) => {
      const e = s.entries.get(id);
      if (e === undefined) throw new Error(id);
      return e;
    };
    expect(waiverOf(s, get("sync.SYN-2"))?.reason).toBe("No Android app.");
    expect(waiverOf(s, get("sync.SNP-1"))?.reason).toBe("Own backups.");
    expect(waiverOf(s, get("sync.SYN-1"))).toBeUndefined();
    expect(s.overrides.get("sync.lifetime")?.value).toBe("5min");
  });

  test("items without an order come last, by title", () => {
    const s = spec({
      "index.json": { title: "Root" },
      "b.json": { title: "Bravo" },
      "a.json": { title: "Alpha" },
      "z.json": { title: "Zulu", order: 1 },
    });
    expect(s.root.children.map((c) => c.title)).toEqual(["Zulu", "Alpha", "Bravo"]);
  });

  test("a file that isn't JSON is reported, and the rest still loads", () => {
    const s = spec({ "index.json": { title: "Root" }, "bad.json": "{ \"title\": ", "ok.json": { title: "Ok" } });
    expect(messages(s).some((m) => m.startsWith("Not valid JSON"))).toBe(true);
    expect(s.items.get("ok")?.title).toBe("Ok");
  });

  test("an entry that doesn't fit is left out, its siblings kept", () => {
    const s = spec({ "index.json": { title: "Root", requirements: [{ id: "A-1" }, { id: "A-2", text: "Fine." }] } });
    expect([...s.entries.keys()]).toEqual(["A-2"]);
    expect(s.problems).toHaveLength(1);
    expect(s.problems[0]?.span.start.line).toBeGreaterThan(0);
  });
});

describe("groundwork", () => {
  test("a sentence, or its text with known ways, both read as { text, ways }", () => {
    const s = spec({
      "index.json": { title: "Root" },
      "chat/index.json": {
        title: "Chat",
        shared: { id: "chat" },
        groundwork: [
          "The app has settings the user can open.",
          { text: "The app has a place for a chat beside the screen.", ways: ["a side panel", "a window of its own"] },
          { text: "The app's schema changes only through migrations." },
        ],
      },
    });
    expect(messages(s)).toEqual([]);
    expect(s.items.get("chat")?.groundwork.map(({ text, ways }) => ({ text, ways }))).toEqual([
      { text: "The app has settings the user can open.", ways: [] },
      { text: "The app has a place for a chat beside the screen.", ways: ["a side panel", "a window of its own"] },
      { text: "The app's schema changes only through migrations.", ways: [] },
    ]);
    // Each item knows where it is written, for the outline to follow the cursor.
    expect(s.items.get("chat")?.groundwork.map((g) => g.range.start.line)).toEqual([6, 7, 14]);
  });

  test("an item that doesn't fit is reported and left out, the rest still read", () => {
    const s = spec({
      "index.json": { title: "Root" },
      "chat/index.json": {
        title: "Chat",
        shared: { id: "chat" },
        groundwork: ["", "The app has settings.", { text: "With an id.", id: "G-1" }, { text: "No ways.", ways: [] }, { text: "Fine.", ways: ["one"] }, 3],
      },
    });
    expect(s.items.get("chat")?.groundwork.map((g) => g.text)).toEqual(["The app has settings.", "Fine."]);
    // An empty sentence, a key the format doesn't have, no ways in `ways`, and something that is neither shape.
    expect(messages(s)).toEqual([
      "Too small: expected string to have >=1 characters",
      "Unrecognized key: \"id\"",
      "Too small: expected array to have >=1 items",
      "A groundwork item is a sentence, or { \"text\": a sentence, \"ways\": known ways to make it true }.",
    ]);
    expect(s.problems.map((p) => p.span.start.line)).toEqual([6, 8, 14, 22]);
  });

  test("an empty list, or one that isn't a list, is reported", () => {
    const empty = spec({ "index.json": { title: "Root" }, "chat/index.json": { title: "Chat", shared: { id: "chat" }, groundwork: [] } });
    expect(messages(empty)).toEqual(["groundwork lists at least one item; leave it out when there is none."]);
    const notList = spec({ "index.json": { title: "Root" }, "chat/index.json": { title: "Chat", shared: { id: "chat" }, groundwork: "The app has settings." } });
    expect(messages(notList)).toEqual(["groundwork is a list."]);
  });
});

describe("problems", () => {
  test("what the spec checks catch", () => {
    const s = spec({
      "index.json": {
        title: "Root",
        stories: [{ id: "US-1", as: "a", want: "b", requirements: ["#V-1", "#NOPE-1"] }],
        requirements: [
          { id: "A-1", text: "One.", related: ["missing/item"] },
          { id: "A-1", text: "Twice." },
          { id: "A-2", text: "Third version.", version: 3, history: [{ version: 1, text: "First.", reason: "x" }] },
        ],
        values: [{ id: "V-1", type: "number", value: 3 }],
        figures: [{ src: "pics/gone.png" }],
      },
    });
    expect(messages(s)).toEqual([
      "A-1 is used twice: also in \"Root\".",
      "US-1: #V-1 isn't a requirement; a story names the requirements that make it true.",
      "US-1: \"#NOPE-1\" isn't in the spec.",
      "A-1: \"missing/item\" isn't in the spec.",
      "At version 3, its history holds versions [1,2], not [1].",
      "The figure pics/gone.png isn't there.",
    ]);
  });

  test("a shared part keeps to its namespace and to itself", () => {
    const s = spec({
      "index.json": { title: "Root", requirements: [{ id: "OWN-1", text: "Product's own." }] },
      "sync/index.json": {
        title: "Sync Engine",
        shared: { id: "sync", logo: "sync/logo.png" },
        requirements: [
          { id: "SYN-1", text: "Not namespaced." },
          { id: "sync.SYN-2", text: "Points out.", related: ["#OWN-1"] },
        ],
      },
    });
    expect(messages(s)).toEqual([
      "The logo sync/logo.png isn't there.",
      "A shared part's folder is named after its title, \"Sync Engine\": sync-engine.",
      "Ids in this part start with \"sync.\".",
      "sync.SYN-2: \"#OWN-1\" is outside the shared part \"sync\". A shared part refers only to itself; a product that copies it may not have the rest.",
    ]);
  });

  test("imports that don't match the folders", () => {
    const s = spec({
      "index.json": {
        title: "Root",
        imports: [
          { id: "sync", at: "gone" },
          { id: "sync", at: "local", waived: [{ ref: "#OWN-1", reason: "x" }] },
        ],
        requirements: [{ id: "OWN-1", text: "Own." }],
      },
      "local/index.json": { title: "Local" },
    });
    expect(messages(s)).toEqual([
      ".spec/gone isn't there; import the part again.",
      ".spec/local is the part \"(not shared)\", not \"sync\".",
      "Only what an imported part says can be waived; #OWN-1 is the product's own.",
    ]);
  });

  test("only a shared part's index.json lists groundwork", () => {
    const s = spec({
      "index.json": { title: "Root", groundwork: ["The app has settings."] },
      "sync/index.json": { title: "Sync", shared: { id: "sync" }, groundwork: ["The app has settings."] },
      "sync/pairing.json": { title: "Pairing", groundwork: [{ text: "The app has settings." }] },
    });
    expect(messages(s)).toEqual(["Only a shared part's index.json lists groundwork.", "Only a shared part's index.json lists groundwork."]);
    expect(s.problems.map((p) => p.span.file)).toEqual([join(DIR, "index.json"), join(DIR, "sync/pairing.json")]);
    // Left out where it doesn't belong, shown where it does.
    expect(s.root.groundwork).toEqual([]);
    expect(s.items.get("sync/pairing")?.groundwork).toEqual([]);
    expect(s.items.get("sync")?.groundwork.map((g) => g.text)).toEqual(["The app has settings."]);
  });

  test("groundwork says what the app is like, not which other part makes it so", () => {
    const s = spec({
      "index.json": { title: "Root" },
      "sync/index.json": { title: "Sync", shared: { id: "sync" }, requirements: [{ id: "sync.SYN-1", text: "Devices sync." }] },
      "chat/index.json": {
        title: "Chat",
        shared: { id: "chat" },
        groundwork: [
          "The app uses Sync for its data.",
          { text: "The app keeps its data in SQLite.", ways: ["as sync.SYN-1 asks", "a second connection"] },
          "Chat history is kept, and synced across devices.",
        ],
      },
    });
    expect(messages(s)).toEqual([
      "Groundwork names the shared part \"sync\". Say what the app must be like instead, so any way of making it true will do.",
      "Groundwork names the shared part \"sync\". Say what the app must be like instead, so any way of making it true will do.",
    ]);
    // On the sentence, and on the way, that name it; its own title is fine.
    expect(s.problems.map((p) => p.span.start.line)).toEqual([6, 10]);
  });

  test("an item's deprecation reaches its entries", () => {
    const s = spec({
      "index.json": { title: "Root" },
      "old.json": { title: "Old", deprecation: { reason: "Gone." }, requirements: [{ id: "O-1", text: "x" }] },
    });
    const entry = s.entries.get("O-1");
    expect(entry && deprecationOf(entry)?.reason).toBe("Gone.");
  });
});

describe("citations", () => {
  test("the products' grammar: a comment line, Spec:, ids by commas", () => {
    const text = [
      "// Spec: SYN-8, SYN-19",
      "  /**",
      "   * Spec: tandem.SYN-5@2 */",
      "# Spec: PY-1",
      "const x = 1; // Spec: NOT-1",
      "// `Spec: ID` in prose",
    ].join("\n");
    expect(findCitations("f.ts", text).map((c) => [c.id, c.version, c.line, text.split("\n")[c.line]?.slice(c.start, c.end)])).toEqual([
      ["SYN-8", undefined, 0, "SYN-8"],
      ["SYN-19", undefined, 0, "SYN-19"],
      ["tandem.SYN-5", 2, 2, "tandem.SYN-5@2"],
      ["PY-1", undefined, 3, "PY-1"],
    ]);
  });

  test("CRLF files", () => {
    expect(findCitations("f.ts", "a\r\n// Spec: A-1\r\n").map((c) => [c.id, c.line, c.end])).toEqual([["A-1", 1, 12]]);
  });
});
