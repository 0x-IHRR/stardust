import { expect, it } from "vite-plus/test";
import { parseClaudeMcpServers, parseCodexMcpServers } from "./McpServerList.ts";

it("reads Codex mcp_servers tables without args, env or secrets", () => {
  const servers = parseCodexMcpServers(`
model = "x"
[mcp_servers.context7]
command = "/opt/node/bin/node" # fixture-only-comment
args = ["--secret-token=abc"]

[mcp_servers.node_repl]
command = "/Apps/node_repl"
[mcp_servers.node_repl.env]
API_KEY = "sk-123"

[mcp_servers."trend-radar"]
url = "https://api.example.com/mcp"
enabled = false # fixture-only-comment

[profiles.fast]
command = "not-mcp"
`);
  expect(servers).toEqual([
    { name: "context7", agent: "codex", transport: "stdio", target: "node", enabled: true },
    { name: "node_repl", agent: "codex", transport: "stdio", target: "node_repl", enabled: true },
    {
      name: "trend-radar",
      agent: "codex",
      transport: "http",
      target: "api.example.com",
      enabled: false,
    },
  ]);
  expect(JSON.stringify(servers)).not.toMatch(/sk-123|secret-token|fixture-only-comment/);
});

it("reads Claude mcpServers and ignores broken files", () => {
  expect(
    parseClaudeMcpServers(
      JSON.stringify({
        mcpServers: {
          docs: { url: "https://docs.example/mcp" },
          off: { command: "x", disabled: true },
        },
      }),
    ),
  ).toEqual([
    { name: "docs", agent: "claude", transport: "http", target: "docs.example", enabled: true },
    { name: "off", agent: "claude", transport: "stdio", target: "x", enabled: false },
  ]);
  expect(parseClaudeMcpServers("{not json")).toEqual([]);
});

it("shows only the executable for Windows drive and UNC paths", () => {
  for (const command of [String.raw`D:\tool dir\helper.exe`, String.raw`\\host\share\helper.exe`]) {
    const json = JSON.stringify({ mcpServers: { demo: { command } } });
    expect(parseClaudeMcpServers(json)[0]?.target).toBe("helper.exe");
    expect(parseCodexMcpServers(`[mcp_servers.demo]\ncommand = '${command}'`)[0]?.target).toBe(
      "helper.exe",
    );
  }
});
