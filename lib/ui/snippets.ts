// Ready-to-paste MCP connection snippets (UI_GUIDE.md §5.4, §6), shared by the landing page
// and the profile page (which fills in a freshly created token).
export const TOKEN_PLACEHOLDER = "tg_YOUR_TOKEN";

export type Snippet = { id: string; label: string; language: string; code: string };

export function mcpSnippets(origin: string, token: string = TOKEN_PLACEHOLDER): Snippet[] {
  const url = `${origin}/mcp`;
  return [
    {
      id: "inspector",
      label: "MCP Inspector",
      language: "text",
      code: [
        "npx @modelcontextprotocol/inspector",
        "",
        "Transport type: Streamable HTTP",
        `URL:            ${url}`,
        `Header:         Authorization: Bearer ${token}`,
      ].join("\n"),
    },
    {
      id: "cursor",
      label: "Cursor mcp.json",
      language: "json",
      code: JSON.stringify({ mcpServers: { "twiggy-genie": { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      language: "json",
      // The header goes through an env var: mcp-remote's documented way to avoid spaces in args.
      code: JSON.stringify(
        {
          mcpServers: {
            "twiggy-genie": {
              command: "npx",
              args: ["mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
              env: { AUTH_HEADER: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
    },
  ];
}

export function evalTokenCurl(origin: string): string {
  return [
    `curl -X POST ${origin}/api/eval/token \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`,
  ].join("\n");
}
