// PROTOTYPE (#44): locate a season page's Castaways table (first top-level table under h2#Castaways, before any h3).
export function castTable(doc: any): Element {
  const h2 = [...doc.querySelectorAll("h2")].find((h: any) => h.id === "Castaways" || h.textContent.trim() === "Castaways");
  if (!h2) throw new Error("no Castaways h2");
  // Parsoid wraps each section in <section>; walk following elements in document order.
  const section = h2.closest("section") ?? h2.parentElement;
  for (const el of section.querySelectorAll("h3, table")) {
    if (el.tagName === "H3") break;
    if (el.tagName === "TABLE" && !el.parentElement.closest("table")) return el;
  }
  throw new Error("no cast table");
}
