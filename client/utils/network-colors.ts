/**
 * Telco colors for network tabs and buttons: MTN yellow, AirtelTigo blue,
 * Telecel red. Each network has an idle tint and a solid selected state, on
 * light pages and on the dark agent buy page.
 */

type Family = "mtn" | "airteltigo" | "telecel" | "other";

function family(network: string): Family {
  const n = String(network || "").toLowerCase();
  if (n.startsWith("mtn")) return "mtn";
  if (n === "telecel") return "telecel";
  if (n === "airteltigo" || n === "at" || n.startsWith("at-")) return "airteltigo";
  return "other";
}

const LIGHT: Record<Family, { idle: string; selected: string }> = {
  mtn: {
    idle: "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100",
    selected: "border-amber-400 bg-amber-400 text-neutral-900",
  },
  airteltigo: {
    idle: "border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100",
    selected: "border-blue-600 bg-blue-600 text-white",
  },
  telecel: {
    idle: "border-red-200 bg-red-50 text-red-800 hover:bg-red-100",
    selected: "border-red-600 bg-red-600 text-white",
  },
  other: {
    idle: "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50",
    selected: "border-neutral-900 bg-neutral-900 text-white",
  },
};

const DARK: Record<Family, { idle: string; selected: string }> = {
  mtn: {
    idle: "border-amber-400/40 bg-amber-400/10 text-amber-200",
    selected: "border-amber-400 bg-amber-400 text-neutral-900",
  },
  airteltigo: {
    idle: "border-blue-500/40 bg-blue-500/10 text-blue-200",
    selected: "border-blue-600 bg-blue-600 text-white",
  },
  telecel: {
    idle: "border-red-500/40 bg-red-500/10 text-red-200",
    selected: "border-red-600 bg-red-600 text-white",
  },
  other: {
    idle: "border-neutral-700/50 bg-neutral-800/90 text-neutral-200",
    selected: "border-emerald-500 bg-emerald-500/10 text-white",
  },
};

export function networkColors(network: string, theme: "light" | "dark" = "light") {
  return (theme === "dark" ? DARK : LIGHT)[family(network)];
}

// Written out in full so Tailwind finds them (it can't see classes built from strings).
const TAB_ACTIVE: Record<Family, string> = {
  mtn: "data-[state=active]:border-amber-400 data-[state=active]:bg-amber-400 data-[state=active]:text-neutral-900",
  airteltigo: "data-[state=active]:border-blue-600 data-[state=active]:bg-blue-600 data-[state=active]:text-white",
  telecel: "data-[state=active]:border-red-600 data-[state=active]:bg-red-600 data-[state=active]:text-white",
  other: "data-[state=active]:border-neutral-900 data-[state=active]:bg-neutral-900 data-[state=active]:text-white",
};

/** Radix tab classes: tinted when idle, solid when active. */
export function networkTabClasses(network: string) {
  const f = family(network);
  return `${LIGHT[f].idle} ${TAB_ACTIVE[f]}`;
}
