// Markdown in Genie's replies: bold, lists, line breaks; raw HTML stays text (no DB).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown, previewLead } from "../components/markdown";

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("Markdown", () => {
  it("bold, italic and code", () => {
    expect(render("Total **₹343**, *about* 43 min, id `cf_x`")).toContain(
      "Total <strong>₹343</strong>, <em>about</em> 43 min, id <code",
    );
  });

  it("bullet and numbered lists", () => {
    const html = render("Options:\n- Masala Dosa ₹272\n- Idli ₹120\n\n1. first\n2. second");
    expect(html).toContain("<p>Options:</p>");
    expect(html).toContain("<ul");
    expect(html).toContain("<li>Masala Dosa ₹272</li><li>Idli ₹120</li>");
    expect(html).toContain("<ol");
    expect(html).toContain("<li>first</li><li>second</li>");
  });

  it("single newlines are line breaks; blank lines start a new paragraph", () => {
    expect(render("one\ntwo\n\nthree")).toContain("<p>one<br/>two</p><p>three</p>");
  });

  it("raw HTML is shown as text, never as markup", () => {
    const html = render('<img src=x onerror="alert(1)"> **hi** <script>alert(1)</script>');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("<strong>hi</strong>");
  });

  it("snake_case words are not italicised", () => {
    expect(render("call place_order with high_value_ack")).not.toContain("<em>");
  });
});

describe("text above a preview card", () => {
  it("is one short line: the item list is dropped", () => {
    const text = "Here's your order:\n- 1 × Masala Dosa ₹272\n- Delivery ₹40\nTotal ₹343, 43 min. Reply yes to confirm.";
    expect(previewLead(text)).toBe("Here's your order.");
  });
  it("keeps a budget or unverifiable-allergen warning", () => {
    const text = "Preview ready: ₹620, 40 min.\n- 2 × Thali\nNote: this is over your ₹500 budget.\nSesame can't be verified.";
    expect(previewLead(text)).toBe("Preview ready: ₹620, 40 min.\nNote: this is over your ₹500 budget.\nSesame can't be verified.");
  });
  it("a one-line reply is unchanged", () => {
    expect(previewLead("Here's your order: ₹343, 43 min. Confirm below.")).toBe("Here's your order: ₹343, 43 min. Confirm below.");
  });
});
