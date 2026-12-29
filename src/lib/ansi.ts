export interface AnsiSegment {
  text: string;
  color?: string;
  bgColor?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export type ConsoleTheme = "light" | "dark";

// High-contrast accessible palettes tuned for both light (#F6F8FA) and dark (#111820) log canvases
const LIGHT_COLORS: Record<number, string> = {
  30: "#17212B", // black
  31: "#A3241B", // red
  32: "#166534", // green
  33: "#8F4700", // yellow / amber
  34: "#1D4ED8", // blue
  35: "#7E22CE", // magenta
  36: "#0B5A62", // cyan / teal
  37: "#4B5965", // white (dark ink on light canvas)
  90: "#5F6B76", // bright black (gray)
  91: "#C81E1E", // bright red
  92: "#15803D", // bright green
  93: "#A16207", // bright yellow
  94: "#2563EB", // bright blue
  95: "#9333EA", // bright magenta
  96: "#0E7490", // bright cyan
  97: "#334155", // bright white (readable dark slate on light canvas)
};

const DARK_COLORS: Record<number, string> = {
  30: "#94A3B8", // black -> readable slate on dark canvas
  31: "#F87171", // red
  32: "#4ADE80", // green
  33: "#FBBF24", // yellow
  34: "#60A5FA", // blue
  35: "#C084FC", // magenta
  36: "#2DD4BF", // cyan
  37: "#E2E8F0", // white
  90: "#94A3B8", // bright black
  91: "#FCA5A5", // bright red
  92: "#86EFAC", // bright green
  93: "#FDE047", // bright yellow
  94: "#93C5FD", // bright blue
  95: "#D8B4FE", // bright magenta
  96: "#5EEAD4", // bright cyan
  97: "#F8FAFC", // bright white
};

const LIGHT_BG_COLORS: Record<number, string> = {
  40: "#E2E8F0",
  41: "#FEE2E2",
  42: "#DCFCE7",
  43: "#FEF3C7",
  44: "#DBEAFE",
  45: "#F3E8FF",
  46: "#CCFBF1",
  47: "#F1F5F9",
  100: "#E2E8F0",
  101: "#FECACA",
  102: "#BBF7D0",
  103: "#FDE68A",
  104: "#BFDBFE",
  105: "#E9D5FF",
  106: "#99F6E4",
  107: "#FFFFFF",
};

const DARK_BG_COLORS: Record<number, string> = {
  40: "#1E293B",
  41: "#7F1D1D",
  42: "#14532D",
  43: "#78350F",
  44: "#1E3A8A",
  45: "#581C87",
  46: "#134E4A",
  47: "#334155",
  100: "#334155",
  101: "#991B1B",
  102: "#166534",
  103: "#92400E",
  104: "#1D4ED8",
  105: "#6B21A8",
  106: "#115E59",
  107: "#475569",
};

// Matches OSC sequences, SGR CSI sequences, and other CSI/ESC sequences
const ANSI_TOKEN_RE =
  // eslint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[([0-9;]*)m|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;

const ANSI_STRIP_RE =
  // eslint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;

export function stripAnsi(input: string): string {
  if (!input.includes("\x1b")) return input;
  return input.replace(ANSI_STRIP_RE, "");
}

function color256ToHex(n: number, theme: ConsoleTheme): string | undefined {
  if (n < 0 || n > 255) return undefined;
  const palette = theme === "dark" ? DARK_COLORS : LIGHT_COLORS;
  if (n < 8) return palette[30 + n];
  if (n < 16) return palette[90 + (n - 8)];
  if (n < 232) {
    const idx = n - 16;
    const r = Math.floor(idx / 36);
    const g = Math.floor((idx % 36) / 6);
    const b = idx % 6;
    const toChannel = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return `rgb(${toChannel(r)}, ${toChannel(g)}, ${toChannel(b)})`;
  }
  const gray = 8 + (n - 232) * 10;
  return `rgb(${gray}, ${gray}, ${gray})`;
}

export function parseAnsi(input: string, theme: ConsoleTheme): AnsiSegment[] {
  if (!input.includes("\x1b")) {
    return input ? [{ text: input }] : [];
  }

  const fgPalette = theme === "dark" ? DARK_COLORS : LIGHT_COLORS;
  const bgPalette = theme === "dark" ? DARK_BG_COLORS : LIGHT_BG_COLORS;

  const segments: AnsiSegment[] = [];
  let state: Omit<AnsiSegment, "text"> = {};
  let lastIndex = 0;

  ANSI_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ANSI_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: input.slice(lastIndex, match.index),
        ...state,
      });
    }
    lastIndex = ANSI_TOKEN_RE.lastIndex;

    const sgrParams = match[1];
    if (sgrParams === undefined) {
      // Non-SGR escape sequence (e.g., cursor movement or OSC title): skip cleanly
      continue;
    }

    const codes =
      sgrParams === ""
        ? [0]
        : sgrParams.split(";").map((part) => (part === "" ? 0 : Number(part)));

    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (Number.isNaN(code)) continue;

      if (code === 0) {
        state = {};
      } else if (code === 1) {
        state = { ...state, bold: true };
      } else if (code === 2) {
        state = { ...state, dim: true };
      } else if (code === 3) {
        state = { ...state, italic: true };
      } else if (code === 4) {
        state = { ...state, underline: true };
      } else if (code === 22) {
        state = { ...state, bold: false, dim: false };
      } else if (code === 23) {
        state = { ...state, italic: false };
      } else if (code === 24) {
        state = { ...state, underline: false };
      } else if (code === 39) {
        const { color: _, ...rest } = state;
        state = rest;
      } else if (code === 49) {
        const { bgColor: _, ...rest } = state;
        state = rest;
      } else if (fgPalette[code]) {
        state = { ...state, color: fgPalette[code] };
      } else if (bgPalette[code]) {
        state = { ...state, bgColor: bgPalette[code] };
      } else if (code === 38 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        const c = color256ToHex(codes[i + 2], theme);
        if (c) state = { ...state, color: c };
        i += 2;
      } else if (
        code === 38 &&
        codes[i + 1] === 2 &&
        codes[i + 4] !== undefined
      ) {
        state = {
          ...state,
          color: `rgb(${codes[i + 2]}, ${codes[i + 3]}, ${codes[i + 4]})`,
        };
        i += 4;
      } else if (code === 48 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        const c = color256ToHex(codes[i + 2], theme);
        if (c) state = { ...state, bgColor: c };
        i += 2;
      } else if (
        code === 48 &&
        codes[i + 1] === 2 &&
        codes[i + 4] !== undefined
      ) {
        state = {
          ...state,
          bgColor: `rgb(${codes[i + 2]}, ${codes[i + 3]}, ${codes[i + 4]})`,
        };
        i += 4;
      }
    }
  }

  if (lastIndex < input.length) {
    segments.push({
      text: input.slice(lastIndex),
      ...state,
    });
  }

  return segments;
}
