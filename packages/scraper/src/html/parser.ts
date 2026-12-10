import { Context, Effect, Layer } from "effect";
import { parseHTML } from "linkedom";
import { HtmlParseError } from "../errors.ts";

export interface HtmlElement {
  readonly tagName: string;
  readonly id: string | null;
  readonly classes: ReadonlyArray<string>;
  readonly textContent: string;
  readonly getAttribute: (name: string) => string | null;
  readonly hasClass: (className: string) => boolean;
  readonly children: ReadonlyArray<HtmlElement>;
  readonly parentElement: HtmlElement | null;
  readonly nextElementSibling: HtmlElement | null;
  readonly querySelector: (selector: string) => HtmlElement | null;
  readonly querySelectorAll: (selector: string) => ReadonlyArray<HtmlElement>;
  readonly closest: (selector: string) => HtmlElement | null;
  readonly clone: () => HtmlElement;
  readonly remove: () => void;
  readonly replaceWithText: (text: string) => void;
  readonly sameNode: (other: HtmlElement) => boolean;
}

export interface HtmlDocument {
  readonly querySelector: (selector: string) => HtmlElement | null;
  readonly querySelectorAll: (selector: string) => ReadonlyArray<HtmlElement>;
}

export interface HtmlParserInterface {
  readonly parseDocument: (html: string) => Effect.Effect<HtmlDocument, HtmlParseError>;
}

export class HtmlParser extends Context.Service<HtmlParser, HtmlParserInterface>()(
  "@outwit/scraper/HtmlParser",
) {}

interface RawLinkedomTextNode {
  readonly nodeType: number;
}

interface RawLinkedomDocument {
  readonly querySelector: (selector: string) => RawLinkedomElement | null;
  readonly querySelectorAll: (selector: string) => Iterable<RawLinkedomElement>;
  readonly createTextNode: (text: string) => RawLinkedomTextNode;
}

interface RawLinkedomElement {
  readonly tagName: string;
  readonly textContent: string | null;
  readonly children: Iterable<RawLinkedomElement>;
  readonly parentElement: RawLinkedomElement | null;
  readonly nextElementSibling: RawLinkedomElement | null;
  readonly ownerDocument: RawLinkedomDocument;
  readonly getAttribute: (name: string) => string | null;
  readonly querySelector: (selector: string) => RawLinkedomElement | null;
  readonly querySelectorAll: (selector: string) => Iterable<RawLinkedomElement>;
  readonly closest: (selector: string) => RawLinkedomElement | null;
  readonly cloneNode: (deep?: boolean) => RawLinkedomElement;
  readonly remove: () => void;
  readonly replaceWith: (node: RawLinkedomTextNode) => void;
}

interface RawLinkedomWindow {
  readonly document: RawLinkedomDocument;
}

const rawElements = new WeakMap<HtmlElement, RawLinkedomElement>();

const splitClasses = (rawClass: string | null): ReadonlyArray<string> => {
  if (rawClass === null) {
    return [];
  }

  return rawClass
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
};

const wrapElement = (raw: RawLinkedomElement): HtmlElement => {
  const element: HtmlElement = {
    get tagName() {
      return raw.tagName.toLowerCase();
    },
    get id() {
      return raw.getAttribute("id");
    },
    get classes() {
      return splitClasses(raw.getAttribute("class"));
    },
    get textContent() {
      return raw.textContent ?? "";
    },
    getAttribute: (name) => raw.getAttribute(name),
    hasClass: (className) => splitClasses(raw.getAttribute("class")).includes(className),
    get children() {
      return Array.from(raw.children, wrapElement);
    },
    get parentElement() {
      return raw.parentElement === null ? null : wrapElement(raw.parentElement);
    },
    get nextElementSibling() {
      return raw.nextElementSibling === null ? null : wrapElement(raw.nextElementSibling);
    },
    querySelector: (selector) => {
      const found = raw.querySelector(selector);

      return found === null ? null : wrapElement(found);
    },
    querySelectorAll: (selector) => Array.from(raw.querySelectorAll(selector), wrapElement),
    closest: (selector) => {
      const found = raw.closest(selector);

      return found === null ? null : wrapElement(found);
    },
    clone: () => wrapElement(raw.cloneNode(true)),
    remove: () => {
      raw.remove();
    },
    replaceWithText: (text) => {
      raw.replaceWith(raw.ownerDocument.createTextNode(text));
    },
    sameNode: (other) => rawElements.get(other) === raw,
  };

  rawElements.set(element, raw);

  return element;
};

const wrapDocument = (raw: RawLinkedomDocument): HtmlDocument => ({
  querySelector: (selector) => {
    const found = raw.querySelector(selector);

    return found === null ? null : wrapElement(found);
  },
  querySelectorAll: (selector) => Array.from(raw.querySelectorAll(selector), wrapElement),
});

const parseDocumentLive = Effect.fn("HtmlParser.parseDocument")(function* (
  html: string,
): Effect.fn.Return<HtmlDocument, HtmlParseError> {
  return yield* Effect.try({
    try: () => {
      // SAFETY: linkedom's .d.ts types parseHTML as returning DOM lib `Window & typeof globalThis`,
      // which isn't present in this package's ES2024-only tsconfig. RawLinkedomWindow captures the
      // exact document/element methods linkedom implements at runtime.
      const parsed = parseHTML(
        `<!doctype html><html><body>${html}</body></html>`,
      ) as RawLinkedomWindow;

      return wrapDocument(parsed.document);
    },
    catch: (cause) =>
      new HtmlParseError({
        detail: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
});

export const HtmlParserLive = Layer.succeed(
  HtmlParser,
  HtmlParser.of({
    parseDocument: parseDocumentLive,
  }),
);
