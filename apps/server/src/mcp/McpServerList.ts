// @effect-diagnostics nodeBuiltinImport:off -- Promise-based host config reader and cross-platform basename.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

/**
 * The MCP servers the agents on this machine are configured with, for the workbench's
 * 工具连接 page. Only names and where each one runs are returned: arguments, env and headers
 * can carry secrets and never leave this module.
 */
export interface McpServerSummary {
  readonly name: string;
  readonly agent: "codex" | "claude" | "stardust";
  readonly transport: "stdio" | "http";
  /** The command's file name or the URL's host, e.g. "cua-driver" or "api.suno.com". */
  readonly target: string;
  readonly enabled: boolean;
}

// Only inspect a complete single-line TOML string, ignoring any trailing comment.
const readString = (value: string): string | undefined => {
  const literal = /^\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(value);
  if (literal?.[2] !== undefined) return literal[2];
  if (literal?.[1] === undefined) return undefined;
  try {
    return JSON.parse(`"${literal[1]}"`) as string;
  } catch {
    return undefined;
  }
};

/** Splits `a.b."c.d"` into ["a", "b", "c.d"]. */
function tableKey(header: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of header) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ".") {
      parts.push(current.trim());
      current = "";
    } else current += ch;
  }
  parts.push(current.trim());
  return parts;
}

const targetOf = (command: string | undefined, url: string | undefined) => {
  if (url) {
    try {
      return new URL(url).host;
    } catch {
      return "";
    }
  }
  return command ? NodePath.win32.basename(command) : "";
};

/** Reads `[mcp_servers.<name>]` tables from a Codex config.toml; sub-tables (env) are skipped. */
export function parseCodexMcpServers(toml: string): McpServerSummary[] {
  const servers = new Map<
    string,
    { command?: string | undefined; url?: string | undefined; enabled: boolean }
  >();
  let current: string | null = null;
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^\[([^[\]]+)\]$/.exec(line);
    if (header) {
      const key = tableKey(header[1]!);
      current = key.length === 2 && key[0] === "mcp_servers" && key[1] ? key[1] : null;
      if (current && !servers.has(current)) servers.set(current, { enabled: true });
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    if (!current) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const field = line.slice(0, eq).trim();
    const value = line.slice(eq + 1);
    const entry = servers.get(current)!;
    if (field === "command") entry.command = readString(value);
    else if (field === "url") entry.url = readString(value);
    else if (field === "enabled") entry.enabled = !/^\s*false\s*(?:#.*)?$/.test(value);
  }
  return [...servers].map(([name, entry]) => ({
    name,
    agent: "codex" as const,
    transport: entry.url ? ("http" as const) : ("stdio" as const),
    target: targetOf(entry.command, entry.url),
    enabled: entry.enabled,
  }));
}

/** Reads the top-level `mcpServers` object of a Claude settings file. */
export function parseClaudeMcpServers(json: string): McpServerSummary[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  const servers =
    parsed && typeof parsed === "object"
      ? (parsed as { mcpServers?: unknown }).mcpServers
      : undefined;
  if (!servers || typeof servers !== "object") return [];
  return Object.entries(servers as Record<string, unknown>).flatMap(([name, value]) => {
    if (!value || typeof value !== "object") return [];
    const entry = value as { command?: unknown; url?: unknown; disabled?: unknown };
    const command = typeof entry.command === "string" ? entry.command : undefined;
    const url = typeof entry.url === "string" ? entry.url : undefined;
    return [
      {
        name,
        agent: "claude" as const,
        transport: url ? ("http" as const) : ("stdio" as const),
        target: targetOf(command, url),
        enabled: entry.disabled !== true,
      },
    ];
  });
}

const readText = (path: string) => NodeFSP.readFile(path, "utf8").catch(() => null);

export async function listMcpServers(homeDir: string): Promise<McpServerSummary[]> {
  const [codex, claudeJson, claudeSettings] = await Promise.all([
    readText(
      NodePath.join(process.env.CODEX_HOME ?? NodePath.join(homeDir, ".codex"), "config.toml"),
    ),
    readText(NodePath.join(homeDir, ".claude.json")),
    readText(NodePath.join(homeDir, ".claude", "settings.json")),
  ]);
  const claude = [
    ...(claudeJson ? parseClaudeMcpServers(claudeJson) : []),
    ...(claudeSettings ? parseClaudeMcpServers(claudeSettings) : []),
  ].filter((server, index, all) => all.findIndex((s) => s.name === server.name) === index);
  return [
    // Every agent session Stardust starts gets its own tools (threads, delegation, previews).
    { name: "Stardust", agent: "stardust", transport: "stdio", target: "Stardust", enabled: true },
    ...claude,
    ...(codex ? parseCodexMcpServers(codex) : []),
  ];
}
