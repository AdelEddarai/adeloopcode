/**
 * Engineering tool connections (Plugins page, EngConnectors.tsx): which local MCP server to launch for Excel, KiCad,
 * SPICE and Arduino, from what this machine has. Pure, like notebook.ts's launch choice for Jupyter: presence in,
 * command out — the sheet asks, the runner detects, connections.ts tests the handshake for real.
 *
 * The servers themselves are the community/official projects named in ENG_TOOL_INFO; ACode adds no code of theirs,
 * only the one-click wiring (uvx/npx/pip/Docker as the machine offers) and plain words when a piece is missing.
 */

export type EngToolId = "excel" | "kicad" | "spice" | "arduino";

export interface EngLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** What the detect op found on this machine, per tool kept truthful-separate: launchers, the tool's own command, its app. */
export interface EngPresence {
  uvx: boolean;
  npx: boolean;
  docker: boolean;
  /** The tool's MCP command already on PATH (pip-installed spicebridge / excel-mcp-server / kicad-mcp-server). */
  pip: boolean;
  /** The engineering app the server drives: kicad-cli, ngspice, arduino-cli. Always true for Excel (no app needed). */
  app: boolean;
}

export const ENG_TOOL_INFO: Record<EngToolId, { name: string; blurb: string; installHint: string; needsApp: string | null }> = {
  excel: {
    name: "Excel",
    blurb: "Read and edit .xlsx workbooks — values, formulas, charts, pivots — with no Excel installed.",
    installHint: "Install uv with `pip install uv`, then connect.",
    needsApp: null,
  },
  kicad: {
    name: "KiCad",
    blurb: "Schematics and PCBs: draw, wire, route, DRC/ERC, manufacturing files — from a description.",
    installHint: "Install KiCad, then connect.",
    needsApp: "KiCad",
  },
  spice: {
    name: "SPICE (ngspice)",
    blurb: "Simulate circuits: AC, transient, Monte Carlo, spec verification — before anything is fabricated.",
    installHint: "Install ngspice, then `pip install spicebridge`, then connect.",
    needsApp: "ngspice",
  },
  arduino: {
    name: "Arduino",
    blurb: "Compile, upload and watch serial from connected boards (Arduino, ESP32 and friends).",
    installHint: "Install the Arduino CLI, then connect.",
    needsApp: "arduino-cli",
  },
};

/**
 * The launch command for a tool from what this machine has, or null when no launcher exists yet (the sheet then
 * says the install step plainly instead of a button that cannot work).
 */
export function launchFor(id: EngToolId, p: EngPresence): EngLaunch | null {
  switch (id) {
    case "excel":
      if (p.uvx) return { command: "uvx", args: ["excel-mcp-server", "stdio"], env: {} };
      if (p.pip) return { command: "excel-mcp-server", args: ["stdio"], env: {} };
      return null;
    case "kicad":
      if (p.uvx) return { command: "uvx", args: ["kicad-mcp-server"], env: {} };
      if (p.pip) return { command: "kicad-mcp-server", args: [], env: {} };
      return null;
    case "spice":
      if (p.pip) return { command: "spicebridge", args: [], env: {} };
      if (p.uvx) return { command: "uvx", args: ["spicebridge"], env: {} };
      return null;
    case "arduino":
      if (p.npx) return { command: "npx", args: ["-y", "arduino-mcp"], env: {} };
      return null;
  }
}

/**
 * kicad-cli arguments exporting one schematic or board to SVG (the Schematic panel renders this). Pure so the
 * command shape is tested without KiCad; the runner checks the binary exists and says so plainly when it does not.
 */
export function kicadExportArgs(kind: "sch" | "pcb", outFile: string, inFile: string): string[] {
  return kind === "sch" ? ["sch", "export", "svg", "--output", outFile, inFile] : ["pcb", "export", "svg", "--output", outFile, inFile];
}

export const isSchematicPath = (path: string): boolean => /\.kicad_sch$/i.test(path);
export const isPcbPath = (path: string): boolean => /\.kicad_pcb$/i.test(path);
export const isSheetPath = (path: string): boolean => /\.(xlsx|xlsm|csv|tsv)$/i.test(path);
