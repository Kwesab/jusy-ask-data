import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, FileCode2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CodeBlockProps {
  /** Source shown in the block and copied by the action. */
  code: string;
  /** File name shown in the header. */
  filename?: string;
  /** Header label and the light syntax highlighting. */
  language?: string;
  /** Collapse longer sources to this many lines, with a toggle that shows the rest in place. */
  maxLines?: number;
  className?: string;
}

type TokenKind = "comment" | "string" | "number" | "keyword" | "type" | "function" | "property" | "tag" | "punctuation";

const keywordPattern = /^(?:abstract|as|async|await|break|case|catch|class|const|continue|default|delete|do|else|enum|export|extends|finally|for|from|function|get|if|implements|import|in|instanceof|interface|let|new|of|private|protected|public|readonly|return|set|static|switch|throw|try|type|typeof|var|void|while|with|yield|GET|POST|PUT|PATCH|DELETE|HTTP)$/;
const literalPattern = /^(?:true|false|null|undefined|NaN|Infinity)$/;
const typePattern = /^(?:Array|Boolean|Date|Error|Map|Number|Promise|Record|Set|String|unknown|never|any|boolean|number|string|object)$/;
const tokenPattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$-]*\b|[{}[\]();,.<>:=+*/!?|&-]/g;

// Colors tuned for the dark surface; color supports the text but never replaces it.
const TOKEN_CLASS: Record<TokenKind, string> = {
  comment: "italic text-neutral-500",
  string: "text-[oklch(77%_.15_150)]",
  number: "text-[oklch(80%_.14_75)]",
  keyword: "text-[oklch(78%_.16_285)]",
  type: "text-[oklch(79%_.13_230)]",
  function: "text-[oklch(80%_.13_25)]",
  property: "text-[oklch(79%_.12_85)]",
  tag: "text-[oklch(79%_.13_230)]",
  punctuation: "text-neutral-400",
};

function tokenKind(value: string, source: string, index: number, language: string): TokenKind | undefined {
  if (value.startsWith("//") || value.startsWith("/*")) return "comment";
  if (value.startsWith("\"") || value.startsWith("'") || value.startsWith("`")) {
    return language === "json" && /^\s*:/.test(source.slice(index + value.length)) ? "property" : "string";
  }
  if (/^\d/.test(value)) return "number";
  if (keywordPattern.test(value) || literalPattern.test(value)) return "keyword";
  if (typePattern.test(value)) return "type";
  if (/^[{}[\]();,.<>:=+*/!?|&-]$/.test(value)) return "punctuation";

  const after = source.slice(index + value.length);
  if (language === "http" && /^:/.test(after)) return "property";
  if (/^\s*\(/.test(after) && language !== "json") return "function";
  if ((language === "js" || language === "ts") && /^\s*:/.test(after)) return "property";
  return undefined;
}

function highlight(code: string, language: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of code.matchAll(tokenPattern)) {
    const value = match[0];
    const index = match.index ?? 0;
    if (cursor < index) parts.push(code.slice(cursor, index));
    const kind = tokenKind(value, code, index, language);
    parts.push(kind
      ? <span className={TOKEN_CLASS[kind]} key={index}>{value}</span>
      : <Fragment key={index}>{value}</Fragment>);
    cursor = index + value.length;
  }
  if (cursor < code.length) parts.push(code.slice(cursor));
  return parts;
}

type CopyState = "idle" | "done" | "error";

/** Copy action. The label swaps in place and the button keeps its width. */
function CopyCodeButton({ value }: { value: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setState("done");
    } catch {
      setState("error");
    }
    timer.current = window.setTimeout(() => setState("idle"), 1600);
  };
  const labels: Record<CopyState, string> = { idle: "Copy code", done: "Copied", error: "Copy failed" };
  return (
    <button
      type="button"
      onClick={() => void run()}
      aria-label={labels[state]}
      className={cn(
        "inline-flex h-9 flex-none items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-800 px-2.5 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-700 active:bg-neutral-600",
        state === "done" && "text-emerald-400",
        state === "error" && "text-red-400",
      )}
    >
      {state === "done" ? <Check className="h-3.5 w-3.5" /> : state === "error" ? <X className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {/* Both labels share one cell, so the width never jumps. */}
      <span className="hidden min-[421px]:inline-grid" aria-hidden="true">
        {Object.values(labels).map((text) => (
          <span key={text} className={cn("col-start-1 row-start-1", text !== labels[state] && "invisible")}>{text}</span>
        ))}
      </span>
    </button>
  );
}

/**
 * A code sample with a file header, a copy action and light syntax
 * highlighting. Long samples collapse to `maxLines` with a toggle that
 * slides the rest open in place.
 */
export default function CodeBlock({ code, filename, language = "js", maxLines, className }: CodeBlockProps) {
  const lang = language.toLowerCase().replace(/^\./, "");
  const preId = useId();
  const lineCount = code.split("\n").length;
  const collapsible = maxLines != null && maxLines > 0 && lineCount > maxLines;
  const [expanded, setExpanded] = useState(false);
  const open = !collapsible || expanded;
  const preRef = useRef<HTMLPreElement>(null);
  const [sizes, setSizes] = useState<{ full: number; collapsed: number } | null>(null);

  // Measure the full and collapsed heights so the viewport can transition between them.
  useLayoutEffect(() => {
    const pre = preRef.current;
    if (!pre) return;
    const measure = () => {
      const style = getComputedStyle(pre);
      const full = pre.offsetHeight;
      const collapsed = maxLines
        ? Math.min(full, Math.round(maxLines * parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)))
        : full;
      setSizes({ full, collapsed });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pre);
    return () => observer.disconnect();
  }, [maxLines, code]);

  const height = sizes ? (open ? sizes.full : sizes.collapsed) : undefined;
  const expandLabels = [`Show all ${lineCount} lines`, "Show fewer lines"];

  return (
    <section
      aria-label={filename ? `${filename} source code` : `${lang} source code`}
      className={cn("w-full min-w-0 max-w-full overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950", className)}
    >
      <header className="flex min-h-[52px] items-center justify-between gap-3 border-b border-neutral-800 bg-neutral-900 py-2 pl-3 pr-2 sm:pl-4 sm:pr-3">
        <div className="flex min-w-0 items-baseline gap-2 text-sm font-medium text-neutral-300">
          <FileCode2 className="h-4 w-4 flex-none self-center text-neutral-500" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 truncate text-neutral-100">{filename ?? "Source code"}</span>
          <span className="flex-none font-mono text-xs font-normal text-neutral-500 before:mr-2 before:text-neutral-700 before:content-['·']">
            {lang}
          </span>
        </div>
        <CopyCodeButton value={code} />
      </header>

      <div
        className="overflow-hidden transition-[height] duration-300 ease-out motion-reduce:transition-none"
        style={{ height: height ?? (collapsible ? `calc(${maxLines} * 1.7 * 0.8125rem + 2.5rem)` : undefined) }}
      >
        <pre
          ref={preRef}
          id={preId}
          tabIndex={0}
          aria-label="Selectable source code"
          className="m-0 overflow-x-auto whitespace-pre p-4 font-mono text-xs leading-[1.7] text-neutral-100 [font-variant-ligatures:none] [tab-size:2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-500 sm:p-5 sm:text-[0.8125rem]"
        >
          <code className="block">{highlight(code, lang)}</code>
        </pre>
      </div>

      {collapsible && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={preId}
          onClick={() => setExpanded((value) => !value)}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 border-t border-neutral-800 bg-neutral-900 px-4 text-sm font-medium text-neutral-300 transition-colors hover:bg-neutral-800 hover:text-white"
        >
          {/* Both labels reserve the cell, so the chevron never moves when the words change. */}
          <span className="inline-grid">
            {expandLabels.map((text, i) => (
              <span key={text} className={cn("col-start-1 row-start-1", i !== (expanded ? 1 : 0) && "invisible")}>{text}</span>
            ))}
          </span>
          <ChevronDown
            className={cn("h-4 w-4 flex-none text-neutral-500 transition-transform duration-300 motion-reduce:transition-none", expanded && "rotate-180")}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>
      )}
    </section>
  );
}
