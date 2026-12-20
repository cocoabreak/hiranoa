const logicalIds = new WeakMap<Element, string>();
const detailGroups = new WeakMap<Element, string>();
export interface ViewIdMapping {
  get(id: string): string | undefined;
  has(id: string): boolean;
}
const styleMappers = new WeakMap<Element, (mapping: ViewIdMapping) => void>();

export function registerViewStyleMapper(
  style: Element,
  mapper: (mapping: ViewIdMapping) => void
): void {
  styleMappers.set(style, mapper);
}

export function logicalElementId(element: Element): string {
  return logicalIds.get(element) ?? element.id;
}

/** Canonical anchors remain available for navigation, reference copy, and user CSS. */
export function namespaceViewDom(
  root: HTMLElement,
  scope: string,
  options: { headingsOnly?: boolean } = {}
): void {
  const logicalMapping = new Map<string, string>();
  const counts = new Map<string, number>();
  const elements = [...root.querySelectorAll("[id]")];
  const previousIds = new Map(elements.map((element) => [element, element.id]));
  const reserved = new Set(elements.map((element) => `${scope}-${logicalElementId(element)}`));
  const used = new Set<string>();
  for (const element of elements) {
    const logical = logicalElementId(element);
    logicalIds.set(element, logical);
    element.setAttribute("data-logical-id", logical);
    let count = counts.get(logical) ?? 0;
    let id = `${scope}-${logical}`;
    if (count) {
      id = `${scope}-${logical}--duplicate-${count}`;
      while (used.has(id) || reserved.has(id)) {
        count++;
        id = `${scope}-${logical}--duplicate-${count}`;
      }
    }
    counts.set(logical, count + 1);
    used.add(id);
    if (!logicalMapping.has(logical)) logicalMapping.set(logical, id);
    element.id = id;
  }
  // 固定タグで生成した長文では ID は見出しだけ。リンクの # は本文のクリック処理が解決する。
  // SVG、ラベル、ARIA、スタイルの参照を全ノードから探す必要はない。
  if (options.headingsOnly) return;
  const mapping = new Map<string, string>();
  const tableHeaders = new Map<Element, Map<string, string>>();
  const svgMappings = new Map<Element, Map<string, string>>();
  const svgOwners = new Map<Element, Element>();
  // Index each ID once. Local maps never copy the whole document's ID set.
  for (const element of elements) {
    const previous = previousIds.get(element)!;
    if (!mapping.has(previous)) mapping.set(previous, element.id);
    if (element.tagName === "TH") {
      const table = element.closest("table");
      if (table) {
        const headers = tableHeaders.get(table) ?? new Map<string, string>();
        if (!headers.has(previous)) headers.set(previous, element.id);
        tableHeaders.set(table, headers);
      }
    }
    const svg = element.closest("svg");
    if (!svg) continue;
    let local = svgMappings.get(svg);
    if (!local) {
      local = new Map();
      svgMappings.set(svg, local);
    }
    if (!local.has(previous)) local.set(previous, element.id);
    svgOwners.set(element, svg);
  }
  // Already-rewritten references use the previous DOM namespace. Reserve every
  // previous key before adding canonical fallbacks; either namespace may contain
  // text that resembles the other one.
  for (const [logical, actual] of logicalMapping) {
    if (!mapping.has(logical)) mapping.set(logical, actual);
  }
  for (const element of elements) {
    if (element.tagName === "TH") {
      const table = element.closest("table");
      const headers = table && tableHeaders.get(table);
      const id = logicalElementId(element);
      if (headers && !headers.has(id)) headers.set(id, element.id);
    }
    const svg = svgOwners.get(element);
    if (!svg) continue;
    const local = svgMappings.get(svg)!;
    const logical = logicalElementId(element);
    if (!local.has(logical)) local.set(logical, element.id);
  }
  const overlays = new Map<Element, ViewIdMapping>();
  function mappingFor(element: Element): ViewIdMapping {
    const svg = element.closest("svg");
    if (!svg) return mapping;
    let overlay = overlays.get(svg);
    if (!overlay) {
      const get = (id: string): string | undefined => {
        let current: Element | null = svg;
        while (current) {
          const actual = svgMappings.get(current)?.get(id);
          if (actual !== undefined) return actual;
          current = current.parentElement?.closest("svg") ?? null;
        }
        return mapping.get(id);
      };
      overlay = { get, has: (id) => get(id) !== undefined };
      overlays.set(svg, overlay);
    }
    return overlay;
  }
  for (const element of root.querySelectorAll("*")) {
    const references = mappingFor(element);
    for (const attribute of [...element.attributes]) {
      if (attribute.name === "name" && attribute.value && element instanceof HTMLDetailsElement) {
        // 同じ名前の details は排他的に開くため、別ペインの展開状態と分離する。
        const group = detailGroups.get(element) ?? attribute.value;
        detailGroups.set(element, group);
        element.setAttribute("name", `${scope}-${group}`);
      } else if (attribute.name === "headers" && element instanceof HTMLTableCellElement) {
        // 別の表や内側の表に同じ名前の見出しがあっても参照しない。
        const table = element.closest("table");
        const headers = table && tableHeaders.get(table);
        const ids = attribute.value
          .split(/\s+/)
          .map((id) => id && headers?.get(id))
          .filter(Boolean);
        if (ids.length) element.headers = ids.join(" ");
        else element.removeAttribute("headers");
      } else if (
        ["href", "xlink:href"].includes(attribute.name) &&
        attribute.value.startsWith("#")
      ) {
        // Keep link anchors canonical; click navigation is scoped to this root.
        if (element.tagName.toLowerCase() === "a") continue;
        const id = references.get(attribute.value.slice(1));
        if (id) element.setAttribute(attribute.name, `#${id}`);
      } else if (
        ["for", "aria-labelledby", "aria-describedby", "aria-owns"].includes(attribute.name)
      ) {
        // 見出しの名前には子リンクや aria-owns の対象も含まれる。参照を同じ本文内に限る。
        const ids = attribute.value
          .split(/\s+/)
          .map((id) => references.get(id) ?? (attribute.name === "for" ? id : ""))
          .filter(Boolean);
        if (ids.length) element.setAttribute(attribute.name, ids.join(" "));
        else element.removeAttribute(attribute.name);
      } else if (attribute.name !== "id" && attribute.name !== "data-logical-id") {
        const value = attribute.value.replace(
          /url\(["']?#([^\s)'"]+)["']?\)/g,
          (match, id: string) => (references.has(id) ? `url(#${references.get(id)})` : match)
        );
        if (value !== attribute.value) element.setAttribute(attribute.name, value);
      }
    }
    styleMappers.get(element)?.(references);
  }
}
