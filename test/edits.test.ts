import { describe, expect, test } from "bun:test";
import { parse } from "jsonc-parser/lib/esm/main.js";
import { applyOp, commonPrefix, diffRange, nextId, type EditContext } from "../src/editor/edits";
import type { Op } from "../src/editor/protocol";

const ctx: EditContext = { today: "2026-11-28", ids: new Set(["OLD-9"]) };

const file = (o: unknown): string => `${JSON.stringify(o, null, 2)}\n`;

const pairing = file({
  $schema: "x",
  title: "Pairing",
  summary: "How a device joins.",
  requirements: [
    { id: "SYN-9", text: "A device joins by QR code." },
    { id: "SYN-21", text: "Either device shows the code.", level: "should" },
  ],
  values: [{ id: "pairing.lifetime", type: "duration", value: "10min" }],
  related: ["other"],
});

function run(text: string, op: Op): string {
  const result = applyOp(text, op, ctx);
  if ("error" in result) throw new Error(result.error);
  return result.text;
}

function fails(text: string, op: Op): string {
  const result = applyOp(text, op, ctx);
  if (!("error" in result)) throw new Error("expected an error");
  return result.error;
}

// A file's object, for checking what an edit made of it.
const read = (text: string): unknown => parse(text);

describe("requirements", () => {
  test("a wording fix is just an edit", () => {
    const out = run(pairing, { op: "setRequirement", id: "SYN-9", text: "A device joins by a QR code.", level: "must" });
    expect(read(out)).toMatchObject({ requirements: [{ id: "SYN-9", text: "A device joins by a QR code." }, {}] });
    expect(out).not.toContain("version");
  });

  test("a change of meaning is a new version, with what it said and why", () => {
    const out = run(pairing, { op: "setRequirement", id: "SYN-21", text: "Either device shows the code, for 5 minutes.", level: "must", reason: "Codes leaked." });
    expect(read(out)).toMatchObject({
      requirements: [
        {},
        {
          id: "SYN-21",
          text: "Either device shows the code, for 5 minutes.",
          version: 2,
          history: [{ version: 1, text: "Either device shows the code.", level: "should", reason: "Codes leaked.", date: "2026-11-28" }],
        },
      ],
    });
    expect(out).not.toContain('"level": "must"');
    // Keys in the format's order: id, text, level, version, history.
    expect(out.indexOf('"version": 2')).toBeLessThan(out.indexOf('"history"'));
    expect(out.indexOf('"text": "Either device shows the code, for')).toBeLessThan(out.indexOf('"version": 2'));
  });

  test("a change of level needs a reason", () => {
    expect(fails(pairing, { op: "setRequirement", id: "SYN-9", text: "A device joins by QR code.", level: "may" })).toContain("say why");
  });

  test("a deprecated requirement keeps its words", () => {
    const deprecated = run(pairing, { op: "deprecate", subject: { kind: "requirement", id: "SYN-9" }, reason: "Gone.", replacedBy: [] });
    expect(fails(deprecated, { op: "setRequirement", id: "SYN-9", text: "Changed.", level: "must" })).toContain("deprecated");
  });

  test("a new one goes at the end of the list, with a fresh id", () => {
    const out = run(pairing, { op: "addRequirement", id: "SYN-22", text: "  It works offline.  ", level: "may" });
    expect(read(out)).toMatchObject({ requirements: [{}, {}, { id: "SYN-22", text: "It works offline.", level: "may" }] });
    expect(fails(pairing, { op: "addRequirement", id: "SYN-9", text: "x", level: "must" })).toContain("already used");
    expect(fails(pairing, { op: "addRequirement", id: "OLD-9", text: "x", level: "must" })).toContain("never used twice");
  });

  test("the first one makes the list, before values and related", () => {
    const bare = file({ title: "T", values: [], related: ["x"] });
    const out = run(bare, { op: "addRequirement", id: "A-1", text: "One.", level: "must" });
    expect(out.indexOf('"requirements"')).toBeLessThan(out.indexOf('"values"'));
    expect(read(out)).toMatchObject({ requirements: [{ id: "A-1", text: "One." }] });
  });
});

describe("values, stories, references", () => {
  test("a changed value keeps what it was, and why", () => {
    const out = run(pairing, { op: "setValue", id: "pairing.lifetime", value: "5min", reason: "Shorter leaks less." });
    expect(read(out)).toMatchObject({
      values: [{ id: "pairing.lifetime", value: "5min", history: [{ value: "10min", reason: "Shorter leaks less.", date: "2026-11-28" }] }],
    });
    expect(fails(pairing, { op: "setValue", id: "pairing.lifetime", value: "5min", reason: "" })).toContain("Say why");
    expect(fails(pairing, { op: "setValue", id: "pairing.lifetime", value: "five minutes", reason: "x" })).toContain("isn't a duration");
  });

  test("a value of each type is checked", () => {
    expect(fails(pairing, { op: "addValue", id: "c", type: "color", value: "blue" })).toContain("hex");
    const out = run(pairing, { op: "addValue", id: "retry.max", type: "number", value: 5, unit: "times", description: "How often." });
    expect(read(out)).toMatchObject({ values: [{}, { id: "retry.max", type: "number", value: 5, unit: "times", description: "How often." }] });
  });

  test("stories: a new one, and soThat removed when emptied", () => {
    let out = run(pairing, { op: "addStory", id: "US-1", as: "a user", want: "to pair", soThat: "it syncs" });
    expect(out.indexOf('"stories"')).toBeLessThan(out.indexOf('"requirements"'));
    out = run(out, { op: "setStory", id: "US-1", as: "a user", want: "to pair", soThat: "" });
    expect(read(out)).toMatchObject({ stories: [{ id: "US-1", as: "a user", want: "to pair" }] });
    expect(out).not.toContain("soThat");
    out = run(out, { op: "addRef", subject: { kind: "story", id: "US-1" }, field: "requirements", ref: "#SYN-9" });
    expect(read(out)).toMatchObject({ stories: [{ requirements: ["#SYN-9"] }] });
  });

  test("references are added once and removed with their list", () => {
    const subject = { kind: "requirement", id: "SYN-9" } as const;
    let out = run(pairing, { op: "addRef", subject, field: "related", ref: "#SYN-21" });
    expect(run(out, { op: "addRef", subject, field: "related", ref: "#SYN-21" })).toBe(out);
    out = run(out, { op: "removeRef", subject, field: "related", ref: "#SYN-21" });
    expect(out).toBe(pairing);
    expect(fails(pairing, { op: "addRef", subject, field: "related", ref: "#SYN-9@1" })).toContain("itself");
  });

  test("deprecating and restoring an item", () => {
    const out = run(pairing, { op: "deprecate", subject: { kind: "item" }, reason: "Merged into Sync.", replacedBy: ["sync"] });
    expect(read(out)).toMatchObject({ deprecation: { reason: "Merged into Sync.", replacedBy: ["sync"], date: "2026-11-28" } });
    expect(out.indexOf('"deprecation"')).toBeLessThan(out.indexOf('"requirements"'));
    expect(run(out, { op: "restore", subject: { kind: "item" } })).toBe(pairing);
  });

  test("the title can't be emptied; the summary can", () => {
    expect(fails(pairing, { op: "setItemText", field: "title", value: " " })).toContain("title");
    expect(run(pairing, { op: "setItemText", field: "summary", value: "" })).not.toContain("summary");
  });

  test("an edit to a file that isn't JSON is refused", () => {
    expect(fails("{ \"title\": ", { op: "setItemText", field: "title", value: "x" })).toContain("isn't valid JSON");
  });
});

describe("groundwork", () => {
  const chat = {
    $schema: "x",
    title: "Chat",
    shared: { id: "chat" },
    description: "Talking.",
    groundwork: ["The app has settings.", { text: "Rows have random ids.", ways: ["UUIDv7", "migrated integer keys"] }],
    requirements: [{ id: "chat.MSG-1", text: "A message is sent." }],
  };
  const part = file(chat);
  const first = { index: 0, was: "The app has settings." };
  const second = { index: 1, was: "Rows have random ids." };

  test("a new item goes at the end, as a sentence", () => {
    const out = run(part, { op: "addGroundwork", text: "  The app can show a notification.  " });
    expect(read(out)).toMatchObject({ groundwork: ["The app has settings.", {}, "The app can show a notification."] });
    expect(fails(part, { op: "addGroundwork", text: " " })).toContain("Groundwork says");
    expect(fails(part, { op: "addGroundwork", text: "The app has settings." })).toContain("already");
  });

  test("the first item makes the list, after the description and before the entries", () => {
    const bare = file({ title: "Sync", shared: { id: "sync" }, description: "Syncing.", stories: [], requirements: [] });
    const out = run(bare, { op: "addGroundwork", text: "The app has settings." });
    expect(read(out)).toMatchObject({ groundwork: ["The app has settings."] });
    expect(out.indexOf('"description"')).toBeLessThan(out.indexOf('"groundwork"'));
    expect(out.indexOf('"groundwork"')).toBeLessThan(out.indexOf('"stories"'));
    expect(out).toBe(file({ title: "Sync", shared: { id: "sync" }, description: "Syncing.", groundwork: ["The app has settings."], stories: [], requirements: [] }));
  });

  test("only a shared part gets groundwork", () => {
    expect(fails(pairing, { op: "addGroundwork", text: "The app has settings." })).toContain("Only a shared part");
  });

  test("editing an item's text keeps its form", () => {
    let out = run(part, { op: "setGroundwork", ...first, text: "The app has a settings screen." });
    expect(read(out)).toMatchObject({ groundwork: ["The app has a settings screen.", {}] });
    out = run(part, { op: "setGroundwork", ...second, text: "Rows have ids no two devices both make." });
    expect(read(out)).toMatchObject({ groundwork: ["The app has settings.", { text: "Rows have ids no two devices both make.", ways: ["UUIDv7", "migrated integer keys"] }] });
    expect(run(part, { op: "setGroundwork", ...first, text: "The app has settings. " })).toBe(part);
    expect(fails(part, { op: "setGroundwork", ...first, text: "" })).toContain("remove it");
  });

  test("an edit made against groundwork that has changed since is refused", () => {
    expect(fails(part, { op: "setGroundwork", index: 0, was: "Something else.", text: "x" })).toContain("changed");
    expect(fails(part, { op: "removeGroundwork", index: 5, was: "The app has settings." })).toContain("changed");
    expect(fails(part, { op: "removeGroundworkWay", ...second, way: 0, wayWas: "UUIDv4" })).toContain("changed");
  });

  test("an item is removed, not deprecated", () => {
    const out = run(part, { op: "removeGroundwork", ...first });
    expect(read(out)).toMatchObject({ groundwork: [{ text: "Rows have random ids." }] });
    expect(out).not.toContain("deprecation");
    expect(out).not.toContain("The app has settings.");
  });

  test("removing the last item removes the list", () => {
    let out = run(part, { op: "removeGroundwork", ...first });
    out = run(out, { op: "removeGroundwork", index: 0, was: "Rows have random ids." });
    expect(out).not.toContain("groundwork");
    expect(out).toBe(file({ $schema: chat.$schema, title: chat.title, shared: chat.shared, description: chat.description, requirements: chat.requirements }));
  });

  test("a first way turns the sentence into { text, ways }", () => {
    const out = run(part, { op: "addGroundworkWay", ...first, way: " a settings table " });
    expect(read(out)).toMatchObject({ groundwork: [{ text: "The app has settings.", ways: ["a settings table"] }, {}] });
    // Written in the file's own style.
    expect(out).toContain('    {\n      "text": "The app has settings.",\n      "ways": [\n        "a settings table"\n      ]\n    },');
  });

  test("a further way goes at the end of the ways", () => {
    const out = run(part, { op: "addGroundworkWay", ...second, way: "UUIDv4" });
    expect(read(out)).toMatchObject({ groundwork: ["The app has settings.", { ways: ["UUIDv7", "migrated integer keys", "UUIDv4"] }] });
    expect(fails(part, { op: "addGroundworkWay", ...second, way: "UUIDv7" })).toContain("already");
    expect(fails(part, { op: "addGroundworkWay", ...second, way: "" })).toContain("known way");
  });

  test("editing a way", () => {
    const out = run(part, { op: "setGroundworkWay", ...second, way: 1, wayWas: "migrated integer keys", text: "integer keys migrated to random ids" });
    expect(read(out)).toMatchObject({ groundwork: ["The app has settings.", { ways: ["UUIDv7", "integer keys migrated to random ids"] }] });
    expect(fails(part, { op: "setGroundworkWay", ...second, way: 1, wayWas: "migrated integer keys", text: "UUIDv7" })).toContain("already");
    expect(fails(part, { op: "setGroundworkWay", ...second, way: 1, wayWas: "migrated integer keys", text: " " })).toContain("remove it");
  });

  test("removing a way, and the last way turns it back into a sentence", () => {
    let out = run(part, { op: "removeGroundworkWay", ...second, way: 0, wayWas: "UUIDv7" });
    expect(read(out)).toMatchObject({ groundwork: ["The app has settings.", { text: "Rows have random ids.", ways: ["migrated integer keys"] }] });
    out = run(out, { op: "removeGroundworkWay", ...second, way: 0, wayWas: "migrated integer keys" });
    expect(out).toBe(file({ ...chat, groundwork: ["The app has settings.", "Rows have random ids."] }));
  });

  test("adding a way and removing it again gives the file back", () => {
    const out = run(part, { op: "addGroundworkWay", ...first, way: "a settings table" });
    expect(run(out, { op: "removeGroundworkWay", ...first, way: 0, wayWas: "a settings table" })).toBe(part);
  });

  test("a file indented with four spaces stays so", () => {
    const four = `${JSON.stringify({ title: "Chat", shared: { id: "chat" }, groundwork: ["One."] }, null, 4)}\n`;
    const out = run(four, { op: "addGroundworkWay", index: 0, was: "One.", way: "a way" });
    expect(out).toBe(`${JSON.stringify({ title: "Chat", shared: { id: "chat" }, groundwork: [{ text: "One.", ways: ["a way"] }] }, null, 4)}\n`);
  });
});

describe("helpers", () => {
  test("ids", () => {
    expect(nextId("SYN-", ["SYN-1", "SYN-29", "SYN-3", "SYNC-40", "tandem.SYN-50"])).toBe("SYN-30");
    expect(commonPrefix(["tandem.SYN-1", "tandem.SYN-4", "tandem.TRG-1"])).toBe("tandem.SYN-");
    expect(commonPrefix([])).toBeUndefined();
  });

  test("the changed range", () => {
    expect(diffRange("abcdef", "abXYef")).toEqual({ start: 2, end: 4, text: "XY" });
    expect(diffRange("same", "same")).toEqual({ start: 4, end: 4, text: "" });
  });
});
