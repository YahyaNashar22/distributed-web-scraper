import { load } from "cheerio";
import {
  DocumentSchema,
  normalizeUrl,
  type ContentBlock,
  type IPageParser,
} from "@scraper/application";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

export class CheerioPageParser implements IPageParser {
  constructor(
    private readonly _contentSelector = "main, article, .mw-parser-output, body",
    private readonly _fieldSelectors: Record<string, string> = {},
  ) {}

  parse(html: string, sourceUrl: string) {
    const $ = load(html);
    $("script, style, noscript").remove();
    const extractedFields = Object.fromEntries(
      Object.entries(this._fieldSelectors).map(([key, fieldSelector]) => {
        const field = $(fieldSelector).first().clone();
        field.find("br").replaceWith(" ");
        field.find("span, div, dt, dd, li, td, th").each((_, node) => {
          $(node).before(" ").after(" ");
        });
        return [key, clean(field.text())];
      }),
    );
    const sourceLinks = $("a[href]")
      .toArray()
      .map((el) => ({ href: $(el).attr("href")!, text: clean($(el).text()) }));
    $(
      "nav, footer, body > header, aside, form, iframe, [hidden], [aria-hidden=true], .advertisement, .ads, .ad, .mw-editsection, .toc",
    ).remove();
    // Prefer the most specific content container over body, regardless of DOM order.
    const selector = this._contentSelector
      .split(",")
      .map((s) => s.trim())
      .find((s) => $(s).length);
    const root = selector ? $(selector).first() : $("body");
    const blocks: ContentBlock[] = [];
    root
      .find("h1, h2, h3, h4, h5, h6, p, ul, ol, table, dl")
      .each((_, element) => {
        const node = $(element);
        if (node.parentsUntil(selector ?? "body", "table, ul, ol, dl").length)
          return;
        const tag = element.tagName;
        const text = clean(node.text());
        if (!text) return;
        if (/^h[1-6]$/.test(tag)) {
          blocks.push({ type: "heading", level: Number(tag[1]), text });
        } else if (tag === "p") {
          blocks.push({ type: "paragraph", text });
        } else if (tag === "ul" || tag === "ol") {
          blocks.push({
            type: "list",
            ordered: tag === "ol",
            items: node
              .children("li")
              .toArray()
              .map((el) => clean($(el).text())),
          });
        } else if (tag === "dl") {
          blocks.push({
            type: "table",
            headers: ["Term", "Value"],
            rows: node
              .find("dt")
              .toArray()
              .map((term) => [
                clean($(term).text()),
                $(term)
                  .nextUntil("dt", "dd")
                  .toArray()
                  .map((definition) => clean($(definition).text()))
                  .join("; "),
              ]),
          });
        } else if (tag === "table") {
          const headers = node
            .find("thead th")
            .toArray()
            .map((el) => clean($(el).text()));
          const rows: string[][] = [];
          node.find("tr").each((_, row) => {
            if ($(row).parents("thead").length) return;
            const cells = $(row).children("td, th");
            if (
              !headers.length &&
              !rows.length &&
              cells.length &&
              cells.toArray().every((el) => el.tagName === "th")
            ) {
              headers.push(...cells.toArray().map((el) => clean($(el).text())));
            } else if (cells.length)
              rows.push(cells.toArray().map((el) => clean($(el).text())));
          });
          blocks.push({ type: "table", headers, rows });
        }
      });
    const links: { url: string; text: string }[] = [];
    const seen = new Set<string>();
    for (const link of sourceLinks) {
      try {
        const url = normalizeUrl(link.href, sourceUrl);
        const text = link.text;
        const key = JSON.stringify([url, text]);
        if (!seen.has(key)) {
          seen.add(key);
          links.push({ url, text });
        }
      } catch {
        /* Ignore mailto, javascript and malformed links. */
      }
    }
    return DocumentSchema.parse({
      title: clean(root.find("h1").first().text() || $("title").text()),
      blocks,
      links,
      extractedFields,
    });
  }
}
