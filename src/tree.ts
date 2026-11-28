// The spec as an outline: items in their order, each with its stories,
// requirements and values, a shared part's groundwork before them, and how
// much of it the code cites.
import * as vscode from "vscode";
import { coverageOf, describeEntry, describeGroundwork, describeItem } from "./describe";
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

/** A shared part's groundwork, as one folded node. */
export class GroundworkNode {
  constructor(
    readonly state: FolderState,
    readonly item: SpecItem,
  ) {}
}

/** One item of a shared part's groundwork; it has no id, only its place in the list. */
export class GroundworkItemNode {
  constructor(
    readonly state: FolderState,
    readonly item: SpecItem,
    readonly index: number,
  ) {}
}

export type SpecNode = ItemNode | EntryNode | GroundworkNode | GroundworkItemNode;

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
  if (node instanceof GroundworkNode) return `${folder}|${node.item.id}|groundwork`;
  if (node instanceof GroundworkItemNode) return `${folder}|${node.item.id}|groundwork:${node.index}`;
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
    if (node instanceof EntryNode || node instanceof GroundworkItemNode) return [];
    if (node instanceof GroundworkNode) return node.item.groundwork.map((_, i) => new GroundworkItemNode(node.state, node.item, i));
    return [
      // What the product must be like first, before what the part asks of it, as on the part's page.
      ...(node.item.groundwork.length > 0 ? [new GroundworkNode(node.state, node.item)] : []),
      ...node.item.entries.map((entry) => new EntryNode(node.state, entry)),
      ...node.item.children.map((child) => new ItemNode(node.state, child)),
    ];
  }

  getParent(node: SpecNode): SpecNode | undefined {
    if (node instanceof EntryNode) return new ItemNode(node.state, node.entry.item);
    if (node instanceof GroundworkNode) return new ItemNode(node.state, node.item);
    if (node instanceof GroundworkItemNode) return new GroundworkNode(node.state, node.item);
    const parent = node.item.parent;
    return parent === undefined ? undefined : new ItemNode(node.state, parent);
  }

  getTreeItem(node: SpecNode): vscode.TreeItem {
    if (node instanceof ItemNode) return this.itemTreeItem(node);
    if (node instanceof EntryNode) return this.entryTreeItem(node);
    if (node instanceof GroundworkNode) return this.groundworkTreeItem(node);
    return this.groundworkItemTreeItem(node);
  }

  resolveTreeItem(treeItem: vscode.TreeItem, node: SpecNode): vscode.TreeItem {
    if (node instanceof ItemNode) treeItem.tooltip = describeItem(this.ws, node.state, node.item);
    else if (node instanceof EntryNode) treeItem.tooltip = describeEntry(this.ws, node.state, node.entry);
    else if (node instanceof GroundworkItemNode) {
      const g = node.item.groundwork[node.index];
      if (g !== undefined) treeItem.tooltip = describeGroundwork(g);
    }
    return treeItem;
  }

  private groundworkTreeItem(node: GroundworkNode): vscode.TreeItem {
    const t = new vscode.TreeItem("Groundwork", vscode.TreeItemCollapsibleState.Collapsed);
    t.id = nodeId(node);
    t.contextValue = "groundwork";
    t.description = String(node.item.groundwork.length);
    t.tooltip = "What a product must already be like before this part is built.";
    t.iconPath = icon("layers");
    return t;
  }

  private groundworkItemTreeItem(node: GroundworkItemNode): vscode.TreeItem {
    const g = node.item.groundwork[node.index];
    const t = new vscode.TreeItem(g?.text ?? "", vscode.TreeItemCollapsibleState.None);
    t.id = nodeId(node);
    t.contextValue = "groundworkItem";
    const ways = g?.ways.length ?? 0;
    if (ways > 0) t.description = ways === 1 ? "1 known way" : `${ways} known ways`;
    t.iconPath = icon("circle-small");
    t.command = { title: "Open", command: "specExplorer.reveal", arguments: [node.item.file, undefined, node.index] };
    return t;
  }

  private itemTreeItem({ state, item }: ItemNode): vscode.TreeItem {
    const empty = item.entries.length === 0 && item.children.length === 0 && item.groundwork.length === 0;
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

  /** The node for what is at `line` in `file`: the entry or groundwork item written there or above it, else its item. */
  nodeAt(state: FolderState, file: string, line: number): SpecNode | undefined {
    for (const item of state.spec.items.values()) {
      if (item.file !== file) continue;
      const candidates: { line: number; node: () => SpecNode }[] = [
        ...item.entries.map((entry) => ({ line: entry.span.start.line, node: () => new EntryNode(state, entry) })),
        ...item.groundwork.map((g, i) => ({ line: g.range.start.line, node: () => new GroundworkItemNode(state, item, i) })),
      ];
      let best: (typeof candidates)[number] | undefined;
      for (const c of candidates) {
        if (c.line <= line && (best === undefined || c.line > best.line)) best = c;
      }
      return best === undefined ? new ItemNode(state, item) : best.node();
    }
    return undefined;
  }
}
