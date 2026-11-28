# Spec Explorer

A VS Code extension for repositories with a `.spec` folder in the
[spec format](https://github.com/madsbuch/better-github/blob/main/spec-llms.txt):
product specs, and shared specs like [spec-repo](https://github.com/madsbuch/spec-repo).

- **Spec editor.** A spec file opens as the part of the spec it is, not as
  JSON: its stories, requirements and values as a page, with what each is
  related to, what refers to it, where the code cites it, and its earlier
  versions. Everything is edited in place, the way the format wants it:
  - changing what a requirement promises (its words or its level) asks why,
    and makes it a new version with the old text and the reason in its
    history; a wording fix is just an edit;
  - a changed value keeps what it was, with the reason;
  - nothing is deleted: *Deprecate* asks why and what replaces it, and
    deprecated entries are folded away;
  - a new requirement or story gets the next free id, and no id is used twice;
  - *Relate* adds a pointer, picked by id or by words; in a shared part only
    to the part itself.

  Edits go through the file's text, so undo, save, git and anyone else
  editing the file keep working. *Open as JSON* (in the editor's title bar)
  shows the file beside it; *Open in Spec Editor* goes back.

  A shared part's page starts with its *groundwork*: what a product must
  already be like before the part is built, each with its known ways to make
  it true. Groundwork has no ids or history and no code cites it, so it is
  edited plainly in place, with no reason asked: reword an item or a way, add
  and remove ways, add an item (*Add groundwork*, also on a shared part with
  none yet), and *Remove* deletes an item rather than deprecating it. The file
  keeps the smallest form: an item without ways is a plain sentence, and a
  part without groundwork has no `groundwork` key.
- **Outline.** A *Spec* view in the activity bar lists the items in their
  order, each with its user stories, requirements and values, and a shared
  part's groundwork, folded, before them. Shared parts show their logo. In a
  product, an imported part's waived requirements are marked, and values the
  product sets differently show both. The outline follows the cursor in a spec
  file.
- **Coverage.** Once the code cites the spec (`// Spec: SYN-5, SYN-6`), each
  requirement shows whether anything cites it, each item shows how many of its
  requirements are cited, and a code lens above each requirement in the JSON
  counts its citations. Deprecated and waived requirements don't count.
- **Ids everywhere.** In code, in the spec and in prose, hover an id to read
  it. *Go to Definition* jumps to it in the spec, and *Find All References*
  lists what refers to it in the spec and every citation in the code.
  *Spec: Go to Id…* finds an entry by its id or words.
- **Problems.** What the spec checks would fail on shows in the Problems
  panel, as you type: ids used twice, references that lead nowhere, a story
  naming something that isn't a requirement, a version without its history,
  missing figures and logos, and the rules for shared parts (the namespace, the
  folder named after the title, referring only to itself, groundwork only on
  its index.json and naming no other part). In the code: a
  citation of an id the spec doesn't have, of a deprecated or waived
  requirement, of an older version, or of something that isn't a requirement.

The spec format's JSON schema, which every file names in `$schema`, checks the
files' shape as you edit them; this extension doesn't repeat that.

## Citations

A citation is a comment line of its own, as the products' spec tests read it:

```ts
// Spec: SYN-8, SYN-19
/**
 * Spec: tandem.SYN-5@2
 */
# Spec: PY-1
```

The files searched are set by `specExplorer.citationExtensions` and
`specExplorer.citationExcludeFolders`.

## Install

```sh
bun install
bun run package           # builds, then writes spec-vscode-<version>.vsix
code --install-extension "spec-vscode-$(node -p "require('./package.json').version").vsix"
```

Or in VS Code: *Extensions → ⋯ → Install from VSIX…*. To update, raise
`version` in `package.json`, package it and install it again.

## Develop

Open this folder in VS Code and press F5. *Run on spec-repo* and *Run on
my-book* open those sibling checkouts in an Extension Development Host. After
a change, *Developer: Reload Window* there picks it up (the launch bundles
first).

```sh
bun run build   # typecheck, lint and bundle; fails on any type or lint error
bun test        # the spec model, without VS Code
```

`src/model` reads a `.spec` folder and knows nothing of VS Code. The rest is
the extension: `workspace.ts` follows the files, `tree.ts` is the outline,
`language.ts` the hovers, definitions, references and code lenses,
`diagnostics.ts` the Problems panel. The spec editor is `src/editor` (the
custom editor, what it shows, and the edits, which are plain functions of the
file's text) and `src/webview` (the page, in React). The two sides talk in the
messages of `src/editor/protocol.ts`, and each parses what it receives.

The code follows Keel's rules for type safety and the JSON boundary: no casts
but `as const`, no `!`, no `any`, no lint rule switched off by a comment, and
spec files parsed only in `src/model/schemas.ts`, through zod. Packages are
installed only once they are two weeks old (`bunfig.toml`).
