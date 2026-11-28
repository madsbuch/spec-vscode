// Every workspace folder with a `.spec/index.json`: its spec, and the
// citations in its code. Both follow the files as they change on disk and as
// they are edited, unsaved edits included.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import * as vscode from "vscode";
import { findCitations, type Citation } from "./model/citations";
import { loadSpec, type Spec, type SpecFile } from "./model/spec";

export interface FolderState {
  readonly folder: vscode.WorkspaceFolder;
  spec: Spec;
  /** Citations by file. */
  readonly files: Map<string, readonly Citation[]>;
  /** Citations by id, from `files`. */
  byId: Map<string, Citation[]>;
}

const MAX_FILE_SIZE = 1_000_000;
const DEFAULT_EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "kt", "kts", "swift", "java", "go", "py", "rb", "c", "h", "cc", "cpp", "cs", "sql", "sh"];
const DEFAULT_EXCLUDED = ["node_modules", "target", "dist", "out", "build", ".git"];

interface Matcher {
  readonly extensions: ReadonlySet<string>;
  readonly excluded: ReadonlySet<string>;
}

function matcherFor(folder: vscode.WorkspaceFolder): Matcher {
  const config = vscode.workspace.getConfiguration("specExplorer", folder.uri);
  return {
    extensions: new Set(config.get<string[]>("citationExtensions", DEFAULT_EXTENSIONS)),
    excluded: new Set(config.get<string[]>("citationExcludeFolders", DEFAULT_EXCLUDED)),
  };
}

const specDirOf = (folder: vscode.WorkspaceFolder): string => join(folder.uri.fsPath, ".spec");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export class SpecWorkspace implements vscode.Disposable {
  private readonly states = new Map<string, FolderState>();
  private readonly watchers = new Map<string, vscode.Disposable>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [];
  readonly onDidChange = this.emitter.event;

  constructor(private readonly log: vscode.OutputChannel) {}

  async start(): Promise<void> {
    this.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders((e) => {
        for (const folder of e.removed) this.remove(folder);
        for (const folder of e.added) this.add(folder);
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        this.onEdited(e.document);
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        // Closed without saving: what counts is on disk again.
        if (doc.uri.scheme === "file") this.onDiskChange(doc.uri);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("specExplorer")) void this.reloadAll();
      }),
    );
    for (const folder of vscode.workspace.workspaceFolders ?? []) this.add(folder);
    await this.reloadAll();
  }

  get all(): readonly FolderState[] {
    return [...this.states.values()];
  }

  stateFor(uri: vscode.Uri): FolderState | undefined {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    return folder === undefined ? undefined : this.states.get(folder.uri.toString());
  }

  isSpecFile(state: FolderState, path: string): boolean {
    return path.startsWith(state.spec.dir + sep);
  }

  citationsOf(state: FolderState, id: string): readonly Citation[] {
    return state.byId.get(id) ?? [];
  }

  /** Whether the code cites the spec at all; until it does, coverage says nothing. */
  hasCoverage(state: FolderState): boolean {
    return state.byId.size > 0;
  }

  async reloadAll(): Promise<void> {
    await Promise.all((vscode.workspace.workspaceFolders ?? []).map((folder) => this.reload(folder, true)));
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const watcher of this.watchers.values()) watcher.dispose();
    for (const sub of this.subscriptions) sub.dispose();
    this.emitter.dispose();
  }

  private add(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    if (this.watchers.has(key)) return;
    // The spec can appear, change and go; watch for it also while there is none.
    const specWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, ".spec/**"));
    const onSpec = (): void => {
      this.debounce(`spec:${key}`, 150, () => this.reload(folder, false));
    };
    const codeWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "**/*"));
    const onCode = (uri: vscode.Uri): void => {
      if (!uri.fsPath.startsWith(specDirOf(folder) + sep)) this.onDiskChange(uri);
    };
    this.watchers.set(
      key,
      vscode.Disposable.from(
        specWatcher,
        specWatcher.onDidCreate(onSpec),
        specWatcher.onDidChange(onSpec),
        specWatcher.onDidDelete(onSpec),
        codeWatcher,
        codeWatcher.onDidCreate(onCode),
        codeWatcher.onDidChange(onCode),
        codeWatcher.onDidDelete(onCode),
      ),
    );
  }

  private remove(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    this.watchers.get(key)?.dispose();
    this.watchers.delete(key);
    if (this.states.delete(key)) this.emitter.fire();
  }

  /** Reads the spec again; with `rescan`, or when it is new, the code's citations too. */
  private async reload(folder: vscode.WorkspaceFolder, rescan: boolean): Promise<void> {
    const key = folder.uri.toString();
    const dir = specDirOf(folder);
    if (!existsSync(join(dir, "index.json"))) {
      if (this.states.delete(key)) this.emitter.fire();
      return;
    }
    let spec: Spec;
    try {
      spec = loadSpec(dir, this.readSpecFiles(dir), existsSync);
    } catch (error) {
      this.log.appendLine(`Couldn't read ${dir}: ${String(error)}`);
      return;
    }
    const existing = this.states.get(key);
    if (existing !== undefined) {
      existing.spec = spec;
      if (!rescan) {
        this.emitter.fire();
        return;
      }
    }
    const state: FolderState = existing ?? { folder, spec, files: new Map(), byId: new Map() };
    this.states.set(key, state);
    this.emitter.fire();
    await this.scan(state);
  }

  private readSpecFiles(dir: string): SpecFile[] {
    const open = new Map(vscode.workspace.textDocuments.map((doc) => [doc.uri.fsPath, doc]));
    return walk(dir)
      .filter((path) => path.endsWith(".json"))
      .map((path) => ({ path, text: open.get(path)?.getText() ?? readFileSync(path, "utf8") }));
  }

  /** Finds every citation in the folder's code. */
  private async scan(state: FolderState): Promise<void> {
    const started = Date.now();
    const matcher = matcherFor(state.folder);
    if (matcher.extensions.size === 0) return;
    const braces = (names: Iterable<string>): string => `{${[...names].join(",")}}`;
    const uris = await vscode.workspace.findFiles(
      new vscode.RelativePattern(state.folder, `**/*.${braces(matcher.extensions)}`),
      matcher.excluded.size === 0 ? null : `**/${braces(matcher.excluded)}/**`,
    );
    const open = new Map(vscode.workspace.textDocuments.map((doc) => [doc.uri.fsPath, doc]));
    const files = new Map<string, readonly Citation[]>();
    const paths = uris.map((uri) => uri.fsPath).filter((path) => this.matches(state, matcher, path));
    for (let i = 0; i < paths.length; i += 64) {
      await Promise.all(
        paths.slice(i, i + 64).map(async (path) => {
          const text = open.get(path)?.getText() ?? (await this.readSmall(path));
          const citations = text === undefined ? [] : findCitations(path, text);
          if (citations.length > 0) files.set(path, citations);
        }),
      );
    }
    state.files.clear();
    for (const [path, citations] of files) state.files.set(path, citations);
    this.index(state);
    this.log.appendLine(
      `${state.folder.name}: ${state.spec.entries.size} entries; ${[...files.values()].reduce((n, c) => n + c.length, 0)} citations in ${files.size} of ${paths.length} files (${Date.now() - started} ms).`,
    );
    this.emitter.fire();
  }

  private async readSmall(path: string): Promise<string | undefined> {
    try {
      if ((await stat(path)).size > MAX_FILE_SIZE) return undefined;
      return await readFile(path, "utf8");
    } catch {
      return undefined;
    }
  }

  private matches(state: FolderState, matcher: Matcher, path: string): boolean {
    const rel = relative(state.folder.uri.fsPath, path);
    if (rel.startsWith("..") || this.isSpecFile(state, path)) return false;
    const segments = rel.split(sep);
    if (segments.slice(0, -1).some((s) => matcher.excluded.has(s))) return false;
    return matcher.extensions.has(extname(path).slice(1));
  }

  private index(state: FolderState): void {
    const byId = new Map<string, Citation[]>();
    for (const citations of state.files.values()) {
      for (const c of citations) {
        const list = byId.get(c.id);
        if (list === undefined) byId.set(c.id, [c]);
        else list.push(c);
      }
    }
    state.byId = byId;
  }

  private setFile(state: FolderState, path: string, text: string | undefined): void {
    const citations = text === undefined ? [] : findCitations(path, text);
    const had = state.files.has(path);
    if (citations.length > 0) state.files.set(path, citations);
    else state.files.delete(path);
    if (had || citations.length > 0) {
      this.index(state);
      this.emitter.fire();
    }
  }

  private onEdited(doc: vscode.TextDocument): void {
    if (doc.uri.scheme !== "file") return;
    const state = this.stateFor(doc.uri);
    if (state === undefined) return;
    const path = doc.uri.fsPath;
    if (this.isSpecFile(state, path)) {
      this.debounce(`spec:${state.folder.uri.toString()}`, 200, () => this.reload(state.folder, false));
    } else if (this.matches(state, matcherFor(state.folder), path)) {
      this.debounce(`code:${path}`, 300, () => {
        this.setFile(state, path, doc.getText());
        return Promise.resolve();
      });
    }
  }

  private onDiskChange(uri: vscode.Uri): void {
    const state = this.stateFor(uri);
    if (state === undefined) return;
    const path = uri.fsPath;
    if (this.isSpecFile(state, path)) {
      this.debounce(`spec:${state.folder.uri.toString()}`, 150, () => this.reload(state.folder, false));
      return;
    }
    // A folder that went: everything in it went with it.
    for (const file of [...state.files.keys()]) {
      if (file.startsWith(path + sep)) this.setFile(state, file, undefined);
    }
    if (!this.matches(state, matcherFor(state.folder), path)) return;
    // An open file is followed by its edits, not by the disk.
    if (vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath === path && doc.isDirty)) return;
    this.debounce(`code:${path}`, 300, async () => {
      this.setFile(state, path, await this.readSmall(path));
    });
  }

  private debounce(key: string, ms: number, run: () => Promise<void>): void {
    const timer = this.timers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        run().catch((error: unknown) => {
          this.log.appendLine(`${key}: ${String(error)}`);
        });
      }, ms),
    );
  }
}
