import { defineConfig } from "vitepress";

const repo = "https://github.com/viantonugroho11/tools-qa";

export default defineConfig({
  title: "ai-self-test",
  description: "Execution-backed verification for AI coding agents.",
  base: "/tools-qa/",
  cleanUrls: true,
  lastUpdated: true,
  head: [["meta", { name: "theme-color", content: "#6E56CF" }]],
  markdown: {
    config(md) {
      // Docs link to repo files outside docs/ (../skills/..., ../SECURITY.md).
      // Those are not pages, so point them at GitHub instead of 404s.
      const render =
        md.renderer.rules.link_open ??
        ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
      md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
        const href = tokens[idx].attrGet("href");
        if (href?.startsWith("../")) {
          tokens[idx].attrSet("href", `${repo}/blob/main/${href.slice(3)}`);
          tokens[idx].attrSet("target", "_blank");
          tokens[idx].attrSet("rel", "noreferrer");
        }
        return render(tokens, idx, options, env, self);
      };
    },
  },
  themeConfig: {
    nav: [
      { text: "Guide", link: "/getting-started" },
      { text: "MCP tools", link: "/mcp-tools" },
      { text: "Changelog", link: `${repo}/blob/main/CHANGELOG.md` },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/getting-started" },
          { text: "Architecture", link: "/architecture" },
          { text: "Skill", link: "/skill" },
          { text: "Docker", link: "/docker" },
          { text: "Security", link: "/security" },
        ],
      },
      { text: "Reference", items: [{ text: "MCP tools", link: "/mcp-tools" }] },
      {
        text: "Design",
        collapsed: true,
        items: [
          { text: "Roadmap", link: "/roadmap" },
          { text: "RFC: thin MCP", link: "/rfc-thin-mcp" },
          { text: "RFC: ticket-first", link: "/rfc-ticket-first" },
        ],
      },
    ],
    socialLinks: [{ icon: "github", link: repo }],
    editLink: { pattern: `${repo}/edit/main/docs/:path` },
    search: { provider: "local" },
    footer: { message: "Released under the MIT License." },
  },
});
