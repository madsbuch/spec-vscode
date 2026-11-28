// The spec as an outline: items in their order, each with its stories,
// requirements and values, and how much of it the code cites.
import * as vscode from "vscode";
import { coverageOf, describeEntry, describeItem } from "./describe";
import { deprecationOf, formatValue, waiverOf, type Entry, type SpecItem } from "./model/spec";
import type { FolderState, SpecWorkspace } from "./workspace";

export class ItemNode {
  constructor(
    readonly state: FolderState,
    readonly item: SpecItem,
  ) {}
}

export class EntryNode {
  constructor(
    readonly state: FolderState,
    readonly entry: Entry,
  ) {}
}

export type SpecNode = ItemNode | EntryNode;

const VALUE_ICONS: Record<string, string> = {
  color: "symbol-color",
  dimension: "symbol-ruler",
  duration: "watch",
  number: "symbol-number",
  text: "symbol-string",
  font: "symbol-text",
  list: "symbol-enum",
};

const icon = (name: string, color?: string): vscode.ThemeIcon =>
  new vscode.ThemeIcon(name, color === undefined ? undefined : new vscode.ThemeColor(color));

function nodeId(node: SpecNode): string {
  const folder = node.state.folder.uri.toString();
  if (node instanceof ItemNode) return `${folder}|${node.item.id}`;
  // An id can be used twice in a broken spec; the tree needs its nodes apart.
  return `${folder}|${node.entry.item.id}#${node.entry.item.entries.indexOf(node.entry)}:${node.entry.id}`;
}

export class SpecTree implements vscode.TreeDataProvider<SpecNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<undefined>();
  private readonly subscription: vscode.Disposable;
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly ws: SpecWorkspace) {
    this.subscription = ws.onDidChange(() => {
      this.emitter.fire(undefined);
    });
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }

  getChildren(node?: SpecNode): SpecNode[] {
    if (node === undefined) return this.ws.all.map((state) => new ItemNode(state, state.spec.root));
    if (node instanceof EntryNode) return [];
    return [
      ...node.item.entries.map((entry) => new EntryNode(node.state, entry)),
      ...node.item.children.map((child) => new ItemNode(node.state, child)),
    ];
  }

  getParent(node: SpecNode): SpecNode | undefined {
    if (node instanceof EntryNode) return new ItemNode(node.state, node.entry.item);
    const parent = node.item.parent;
    return parent === undefined ? undefined : new ItemNode(node.state, parent);
  }

  getTreeItem(node: SpecNode): vscode.TreeItem {
    return node instanceof ItemNode ? this.itemTreeItem(node) : this.entryTreeItem(node);
  }

  resolveTreeItem(treeItem: vscode.TreeItem, node: SpecNode): vscode.TreeItem {
    treeItem.tooltip = node instanceof ItemNode ? describeItem(this.ws, node.state, node.item) : describeEntry(this.ws, node.state, node.entry);
    return treeItem;
  }

  private itemTreeItem({ state, item }: ItemNode): vscode.TreeItem {
    const empty = item.entries.length === 0 && item.children.length === 0;
    const t = new vscode.TreeItem(
      item.title,
      empty ? vscode.TreeItemCollapsibleState.None : item.id === "" ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
    );
    t.id = nodeId(new ItemNode(state, item));
    t.contextValue = "item";
    t.command = { title: "Open", command: "specExplorer.reveal", arguments: [item.file] };

    const description: string[] = [];
    if (item.id === "" && this.ws.all.length > 1) description.push(state.folder.name);
    const waiver = waiverOf(state.spec, item);
    const deprecation = deprecationOf(item);
    if (waiver !== undefined) description.push("waived");
    else if (deprecation !== undefined) description.push("deprecated");
    else if (this.ws.hasCoverage(state)) {
      const { cited, total } = coverageOf(this.ws, state, item);
      if (total > 0) description.push(`${cited}/${total}`);
    }
    if (item.summary !== undefined) description.push(item.summary);
    t.description = description.join(" · ");

    if (waiver !== undefined) t.iconPath = icon("eye-closed", "disabledForeground");
    else if (deprecation !== undefined) t.iconPath = icon("circle-slash", "disabledForeground");
    else if (item.logo !== undefined) t.iconPath = vscode.Uri.file(item.logo);
    else t.iconPath = icon(item.id === "" ? "book" : item.folder ? "folder" : "file");
    return t;
  }

  private entryTreeItem(node: EntryNode): vscode.TreeItem {
    const { state, entry } = node;
    const t = new vscode.TreeItem(entry.id, vscode.TreeItemCollapsibleState.None);
    t.id = nodeId(node);
    t.contextValue = entry.kind;
    t.command = { title: "Open", command: "specExplorer.reveal", arguments: [entry.item.file, entry.id] };

    const waiver = waiverOf(state.spec, entry);
    const deprecation = deprecationOf(entry);
    const prefix: string[] = [];
    if (waiver !== undefined) prefix.push("waived");
    else if (deprecation !== undefined) prefix.push("deprecated");

    if (entry.kind === "requirement") {
      const r = entry.requirement;
      if ((r.level ?? "must") !== "must") prefix.push(r.level ?? "");
      if ((r.version ?? 1) > 1) prefix.push(`v${r.version ?? 1}`);
      t.description = [...prefix, r.text].join(" · ");
      const cited = this.ws.citationsOf(state, entry.id).length > 0;
      if (waiver !== undefined) t.iconPath = icon("eye-closed", "disabledForeground");
      else if (deprecation !== undefined) t.iconPath = icon("circle-slash", "disabledForeground");
      else if (!this.ws.hasCoverage(state)) t.iconPath = icon("law");
      else t.iconPath = cited ? icon("pass-filled", "testing.iconPassed") : icon("circle-large-outline", "list.warningForeground");
    } else if (entry.kind === "story") {
      const s = entry.story;
      t.description = [...prefix, `As ${s.as}, I want ${s.want}`].join(" · ");
      t.iconPath = icon(deprecation === undefined && waiver === undefined ? "person" : "circle-slash", deprecation === undefined && waiver === undefined ? undefined : "disabledForeground");
    } else {
      const v = entry.value;
      const override = state.spec.overrides.get(v.id);
      const shown = override === undefined ? formatValue(v.value, v.unit) : `${formatValue(override.value, v.unit)} (shared: ${formatValue(v.value, v.unit)})`;
      t.description = [...prefix, shown].join(" · ");
      t.iconPath = icon(VALUE_ICONS[v.type] ?? "symbol-constant", override === undefined ? undefined : "list.highlightForeground");
    }
    return t;
  }

  /** The node for what is at `line` in `file`: the entry written there or above it, else its item. */
  nodeAt(state: FolderState, file: string, line: number): SpecNode | undefined {
    for (const item of state.spec.items.values()) {
      if (item.file !== file) continue;
      let best: Entry | undefined;
      for (const entry of item.entries) {
        if (entry.span.start.line <= line && (best === undefined || entry.span.start.line > best.span.start.line)) best = entry;
      }
      return best === undefined ? new ItemNode(state, item) : new EntryNode(state, best);
    }
    return undefined;
  }
}
