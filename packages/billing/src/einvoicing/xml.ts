/**
 * Just enough XML for e-invoices: escaping text for the documents Studafy writes, and a small
 * parser for checking them (and the authority's samples) without a dependency. It reads elements,
 * attributes, text and the five predefined entities; it rejects what it does not understand
 * (DOCTYPEs, CDATA, mismatched tags) rather than guessing.
 */

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    const value = ENTITIES[entity];
    if (value === undefined) throw new Error(`Unknown XML entity ${match}`);
    return value;
  });
}

const ATTRIBUTE = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** Parse a document into its root element. Throws on anything malformed. */
export function parseXml(xml: string): XmlElement {
  let source = xml.replace(/^\uFEFF/, "");
  source = source.replace(/^\s*<\?xml[^?]*\?>/, "");
  if (/<!DOCTYPE|<!\[CDATA\[/.test(source)) throw new Error("DOCTYPE and CDATA are not supported");
  source = source.replace(/<!--[\s\S]*?-->/g, "");

  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  const tag =
    /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(source)) !== null) {
    const between = source.slice(last, match.index);
    if (between.includes("<")) throw new Error(`Malformed XML near "${between.slice(0, 40)}"`);
    if (stack.length > 0) stack[stack.length - 1]!.text += decode(between);
    else if (between.trim() !== "") throw new Error("Text outside the root element");
    last = tag.lastIndex;

    const [, closing, name, attributeText, selfClosing] = match;
    if (closing) {
      const open = stack.pop();
      if (!open || open.name !== name) throw new Error(`Unexpected </${name}>`);
      continue;
    }
    const attributes: Record<string, string> = {};
    for (const attribute of attributeText!.matchAll(ATTRIBUTE)) {
      attributes[attribute[1]!] = decode(attribute[3] ?? attribute[4] ?? "");
    }
    const element: XmlElement = { name: name!, attributes, children: [], text: "" };
    if (stack.length > 0) stack[stack.length - 1]!.children.push(element);
    else if (root) throw new Error("More than one root element");
    else root = element;
    if (!selfClosing) stack.push(element);
  }
  if (source.slice(last).trim() !== "") throw new Error("Trailing content after the root element");
  if (stack.length > 0) throw new Error(`<${stack[stack.length - 1]!.name}> is never closed`);
  if (!root) throw new Error("No root element");
  return root;
}

/** The first child of `element` at the path of element names, or undefined. */
export function child(element: XmlElement | undefined, ...path: string[]): XmlElement | undefined {
  let current = element;
  for (const name of path) {
    current = current?.children.find((candidate) => candidate.name === name);
  }
  return current;
}

export function children(element: XmlElement | undefined, name: string): XmlElement[] {
  return element?.children.filter((candidate) => candidate.name === name) ?? [];
}

/** The trimmed text at the path, or undefined when the element is missing. */
export function textAt(element: XmlElement | undefined, ...path: string[]): string | undefined {
  const found = child(element, ...path);
  return found === undefined ? undefined : found.text.trim();
}
