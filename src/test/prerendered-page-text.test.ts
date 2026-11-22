import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { generateSitemap } from "../../plugins/generate-sitemap";
import { pageBodyHtml, blogBodyHtml, seoPrerender } from "../../plugins/seo-prerender";
import { blogPosts, isPostPublished } from "../data/blogPosts";

const root = path.resolve(__dirname, "../..");
const sitemapPaths = [...generateSitemap(root).matchAll(/<loc>https:\/\/worldaml\.com([^<]*)<\/loc>/g)].map((m) => m[1] || "/");
const pageText: Record<string, string> = JSON.parse(fs.readFileSync(path.join(root, "src/data/prerenderedPageText.json"), "utf-8"));
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("readable text in each page's first download", () => {
  it("has captured page text for every listed page that isn't a blog post", () => {
    const missing = sitemapPaths.filter((p) => !p.startsWith("/blog/") && !(pageText[p] && textOf(pageText[p]).length >= 300));
    expect(missing).toEqual([]);
  });

  it("contains no drawing or style code from the page", () => {
    const withStyleCode = Object.keys(pageText).filter((route) => /@keyframes|@media|animation:\s/.test(pageText[route]));
    expect(withStyleCode).toEqual([]);
  });

  it("starts the homepage text with its headline", () => {
    expect(pageText["/"].startsWith("<h1>")).toBe(true);
  });

  it("shows the Suite page's real text and links, not just its title", () => {
    const body = pageBodyHtml("/platform/suite");
    expect(body).toContain("<h1>WorldAML Suite</h1>");
    expect(body).toContain('href="/platform/kyc-kyb"');
    expect(textOf(body).length).toBeGreaterThan(2000);
  });

  it("shows a released article in full", () => {
    const post = blogPosts.find((p) => isPostPublished(p) && (p.content ?? []).some((s) => s.type === "p"))!;
    const firstParagraph = post.content!.find((s) => s.type === "p")!.text!;
    expect(textOf(blogBodyHtml(post))).toContain(textOf(firstParagraph.replace(/&/g, "&amp;").replace(/</g, "&lt;")).slice(0, 60));
  });

  it("does not reveal an article's text before its release date", () => {
    const post = blogPosts.find((p) => (p.content ?? []).some((s) => s.type === "p"))!;
    const dayBefore = new Date(new Date(`${post.date}T00:00:00Z`).getTime() - 86400000);
    const body = blogBodyHtml(post, dayBefore);
    const firstParagraph = post.content!.find((s) => s.type === "p")!.text!;
    expect(body).not.toContain(firstParagraph.slice(0, 40));
  });
});

describe("build output", () => {
  let tmp = "";
  afterEach(() => {
    vi.restoreAllMocks();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("writes page text into the published HTML of the Suite and Academy course pages", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prerender-"));
    fs.mkdirSync(path.join(tmp, "dist"));
    fs.copyFileSync(path.join(root, "index.html"), path.join(tmp, "dist/index.html"));
    vi.spyOn(process, "cwd").mockReturnValue(tmp);
    vi.spyOn(console, "log").mockImplementation(() => {});
    (seoPrerender() as unknown as { closeBundle: () => void }).closeBundle();

    const suite = fs.readFileSync(path.join(tmp, "dist/platform/suite/index.html"), "utf-8");
    expect(suite).toContain("<h1>WorldAML Suite</h1>");
    expect(suite).not.toContain("left:-9999px");
    const course = fs.readFileSync(path.join(tmp, "dist/academy/aml-fundamentals/index.html"), "utf-8");
    expect(course).toContain("What you'll learn");
    const home = fs.readFileSync(path.join(tmp, "dist/index.html"), "utf-8");
    expect(home).toContain("data-prerendered");
  });
});
