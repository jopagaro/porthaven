/**
 * The Porthaven Almanac (docs/Porthaven-Almanac.txt), as a reader on the desk.
 *
 *   ctx.open("almanac", { chapter?: "VI", section?: "Shortfall, receivership and rescue", q?: "Gaol" })
 *
 * Every "Almanac, Chapter …" reference in the game opens it at that section: the Book's Almanac buttons
 * ([data-malm]) call ctx.open themselves; the moment cards' terms (.mo-term) and City Hall's (.hc-term)
 * are picked up here by one click listener on the stage. The pause menu has a plaque for it.
 */
import { registerScreen, type ScreenContext } from "../../game/screens";
import TEXT from "../../../../../docs/Porthaven-Almanac.txt?raw";
import "./almanac.css";

interface Section {
  id: string;
  level: number;
  title: string;
}
interface Chapter {
  rn: string;
  title: string;
  id: string;
  sections: Section[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

function inline(s: string): string {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** The Almanac's Markdown as HTML (headings, paragraphs, lists, tables, rules), and its table of contents. */
function render(md: string): { html: string; chapters: Chapter[]; anchors: Map<string, string> } {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  const chapters: Chapter[] = [];
  let para: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  let table: string[][] | null = null;
  let chap: Chapter | null = null;
  const used = new Set<string>();
  const anchors = new Map<string, string>();
  let pending: string[] = [];
  let quote: string[] = [];
  const uid = (base: string) => {
    let id = base || "s";
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  const flush = () => {
    if (quote.length) out.push(`<blockquote>${inline(quote.join(" "))}</blockquote>`);
    quote = [];
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`);
    list = null;
    if (table) {
      const rows = table.filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c.trim())));
      const [head, ...body] = rows;
      out.push(
        `<div class="alm-tbl"><table>${head ? `<thead><tr>${head.map((c) => `<th>${inline(c.trim())}</th>`).join("")}</tr></thead>` : ""}<tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c.trim())}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
    }
    table = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const an = /^\s*<a id="([^"]+)"><\/a>\s*$/.exec(line);
    if (an) {
      pending.push(an[1]!);
      continue;
    }
    const bq = /^>\s?(.*)$/.exec(line);
    if (bq) {
      if (para.length || list || table) flush();
      quote.push(bq[1]!);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = h[1]!.length;
      const title = h[2]!.trim();
      if (level === 1) {
        out.push(`<h1 class="alm-h1">${inline(title)}</h1>`);
        continue;
      }
      const id = uid(slug(title));
      for (const a of pending) anchors.set(a, id);
      pending = [];
      if (level === 2) {
        const m = /^(Chapter ([IVXL]+)\.|Appendix\.)\s*(.*)$/.exec(title);
        chap = { rn: m?.[2] ?? (m ? "App." : ""), title: m?.[3] || title, id, sections: [] };
        chapters.push(chap);
      } else if (chap && level <= 4) chap.sections.push({ id, level, title });
      out.push(`<h${level} id="alm-${id}" class="alm-h${level}">${inline(title)}</h${level}>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (!table) {
        flush();
        table = [];
      }
      table.push(line.trim().replace(/^\||\|$/g, "").split("|"));
      continue;
    }
    const li = /^\s*(?:([-*])|(\d+)\.)\s+(.*)$/.exec(line);
    if (li) {
      const tag = li[1] ? "ul" : "ol";
      if (para.length || table || (list && list.tag !== tag)) flush();
      list ??= { tag, items: [] };
      list.items.push(li[3]!);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
      out.push("<hr>");
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (list && /^\s{2,}/.test(raw)) {
      list.items[list.items.length - 1] += " " + line.trim();
      continue;
    }
    if (list || table) flush();
    para.push(line.trim());
  }
  flush();
  return { html: out.join("\n"), chapters, anchors };
}

export interface AlmanacArg {
  chapter?: string;
  section?: string;
  q?: string;
  /** An anchor of the Almanac's own (<a id="council-disposition">): the heading it stands before. */
  anchor?: string;
  opener?: HTMLElement | null;
}

/** "Almanac, Chapter VI: Shortfall, receivership and rescue." → {chapter, section}; "Almanac: the Debtors’ Gaol…" → {q}. */
export function parseRef(text: string): AlmanacArg | null {
  const m = /Almanac,?\s*(?:Chapter\s+([IVXL]+))?\s*:?\s*([^.]*)/i.exec(text);
  if (!m) return null;
  const chapter = m[1];
  const rest = (m[2] ?? "").trim();
  if (chapter) return rest ? { chapter, section: rest } : { chapter };
  return rest ? { q: rest } : {};
}

function createAlmanac(ctx: ScreenContext) {
  const { html, chapters, anchors } = render(TEXT);
  const el = document.createElement("section");
  el.className = "alm ll-paper";
  el.id = "almanac";
  el.setAttribute("data-ll-panel", "");
  el.setAttribute("aria-labelledby", "almT");
  el.hidden = true;
  el.innerHTML = `<header class="alm-hd"><div><div class="ll-eyebrow">Kept at the Athenaeum Library</div><h2 class="ll-d2" id="almT">The Porthaven Almanac</h2></div>
      <button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" id="almClose" data-tag="Close the Almanac" data-tag-key="Esc">Close <span class="ll-keycap">Esc</span></button></header>
    <div class="alm-body">
      <nav class="alm-toc ll-scroll" aria-label="Chapters"><ol>${chapters
        .map(
          (c) => `<li><button type="button" data-alm-go="${esc(c.id)}" id="almC-${esc(c.id)}"><span class="rn">${esc(c.rn)}</span><span>${esc(c.title)}</span></button>
          <ol class="alm-secs" data-alm-of="${esc(c.id)}" hidden>${c.sections
            .filter((s) => s.level === 3)
            .map((s) => `<li><button type="button" data-alm-go="${esc(s.id)}">${esc(s.title)}</button></li>`)
            .join("")}</ol></li>`,
        )
        .join("")}</ol></nav>
      <article class="alm-text ll-scroll" id="almText" tabindex="0">${html}</article>
    </div>`;
  ctx.mount.appendChild(el);
  const text = el.querySelector<HTMLElement>("#almText")!;
  let open = false;

  const chapterOf = (id: string) => chapters.find((c) => c.id === id || c.sections.some((s) => s.id === id)) ?? null;
  function mark(id: string) {
    const c = chapterOf(id);
    el.querySelectorAll<HTMLElement>("[data-alm-of]").forEach((o) => (o.hidden = o.dataset.almOf !== c?.id));
    el.querySelectorAll<HTMLElement>(".alm-toc [data-alm-go]").forEach((b) => b.toggleAttribute("aria-current", b.dataset.almGo === id || b.dataset.almGo === c?.id));
  }
  function go(id: string) {
    const h = text.querySelector<HTMLElement>(`#alm-${CSS.escape(id)}`);
    if (!h) return;
    text.scrollTop = Math.max(0, h.offsetTop - text.offsetTop - 12);
    mark(id);
    text.querySelectorAll(".is-hit").forEach((x) => x.classList.remove("is-hit"));
    h.classList.add("is-hit");
  }
  /** The section an argument names: chapter + section title (or its start), else the first heading matching `q`. */
  function find(a: AlmanacArg): string | null {
    if (a.anchor && anchors.has(a.anchor)) return anchors.get(a.anchor)!;
    const c = a.chapter ? chapters.find((x) => x.rn.toUpperCase() === a.chapter!.toUpperCase()) : null;
    const want = norm(a.section ?? a.q ?? "");
    const pool = c ? c.sections : chapters.flatMap((x) => x.sections);
    if (want) {
      const exact = pool.find((s) => norm(s.title) === want) ?? pool.find((s) => norm(s.title).startsWith(want) || want.startsWith(norm(s.title)));
      if (exact) return exact.id;
      const words = want.split(" ").filter((w) => w.length > 3 && !["almanac", "chapter", "their", "with"].includes(w));
      const scored = pool.map((s) => ({ s, n: words.filter((w) => norm(s.title).includes(w)).length })).sort((x, y) => y.n - x.n);
      if (scored[0] && scored[0].n > 0) return scored[0].s.id;
    }
    return c?.id ?? null;
  }

  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("#almClose")) return close();
    const g = t.closest<HTMLElement>("[data-alm-go]");
    if (g) go(g.dataset.almGo!);
  });

  function show(a: AlmanacArg = {}) {
    if (!open) {
      open = true;
      el.hidden = false;
      ctx.desk?.open(el, {
        kind: "doc",
        opener: a.opener ?? null,
        label: "The Porthaven Almanac",
        focus: text,
        onClose: () => {
          open = false;
          el.hidden = true;
        },
      });
    }
    const id = find(a) ?? chapters[0]?.id;
    requestAnimationFrame(() => (id ? go(id) : undefined));
  }
  function close() {
    if (open) ctx.desk?.close(el, { reason: "x" });
  }

  // the terms on the moment cards and City Hall's pages: a click opens the Almanac at their section
  ctx.stage.addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(".mo-term, .hc-term");
    if (!t) return;
    const ref: AlmanacArg = parseRef(t.dataset.tagD ?? "") ?? { q: t.dataset.tag ?? t.textContent ?? "" };
    if (t.dataset.almanac) ref.anchor = t.dataset.almanac;
    if (!ref.section && !ref.q) ref.q = t.dataset.tag ?? t.textContent ?? "";
    show({ ...ref, opener: t });
  });

  return { open: (arg: unknown) => show((arg ?? {}) as AlmanacArg), close: () => close(), isOpen: () => open };
}

registerScreen({
  id: "almanac",
  title: "The Porthaven Almanac",
  order: 480,
  init(ctx) {
    if (!ctx.desk) return {};
    try {
      const a = createAlmanac(ctx);
      (window as unknown as { __almanac?: unknown }).__almanac = a;
      return a;
    } catch (e) {
      console.error("[almanac] failed to start", e);
      return {};
    }
  },
});
