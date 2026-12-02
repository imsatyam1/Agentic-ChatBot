import { Check, Copy } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

interface MarkdownRendererProps {
  content: string;
}

interface CodeBlockProps {
  language: string;
  code: string;
}

function CodeBlock({ language, code }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] text-[var(--code-text)] shadow-sm">
      <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2 text-xs text-slate-400">
        <span className="font-mono uppercase tracking-wider">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
          aria-label="Copy code"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const tokenRegex =
    /(\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);
  let partIdx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${partIdx++}`;
    if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const href = match[3].trim();
      if (isSafeHttpUrl(href)) {
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)]"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(match[0]);
      }
    } else if (match[4] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded-md bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[0.875em] text-[var(--text-primary)] border border-[var(--border-subtle)]"
        >
          {match[4]}
        </code>,
      );
    } else if (match[5] !== undefined || match[6] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {match[5] ?? match[6]}
        </strong>,
      );
    } else if (match[7] !== undefined) {
      nodes.push(
        <em key={key} className="italic">
          {match[7]}
        </em>,
      );
    }

    lastIndex = tokenRegex.lastIndex;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function renderTextBlocks(block: string, blockKey: string): ReactNode[] {
  const lines = block.split("\n");
  const elements: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(
        <hr
          key={`${blockKey}-hr-${i}`}
          className="my-4 border-[var(--border-subtle)]"
        />,
      );
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], `${blockKey}-h-${i}`);
      const sizeClasses: Record<number, string> = {
        1: "mt-4 mb-2 text-lg font-bold tracking-tight",
        2: "mt-3.5 mb-1.5 text-base font-semibold tracking-tight",
        3: "mt-3 mb-1 text-[15px] font-semibold",
        4: "mt-2.5 mb-1 text-sm font-semibold",
      };
      elements.push(
        <div
          key={`${blockKey}-h-${i}`}
          role="heading"
          aria-level={level}
          className={`${sizeClasses[level] ?? sizeClasses[3]} text-[var(--text-primary)]`}
        >
          {content}
        </div>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      elements.push(
        <blockquote
          key={`${blockKey}-bq-${i}`}
          className="my-2.5 border-l-2 border-[var(--accent)] pl-3.5 text-[var(--text-secondary)] italic"
        >
          {quoteLines.map((qLine, qIdx) => (
            <p key={qIdx} className="my-0.5 leading-relaxed">
              {renderInline(qLine, `${blockKey}-bq-${i}-${qIdx}`)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      elements.push(
        <ul
          key={`${blockKey}-ul-${i}`}
          className="my-2 list-disc space-y-1 pl-5 text-[var(--text-primary)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `${blockKey}-ul-${i}-${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      elements.push(
        <ol
          key={`${blockKey}-ol-${i}`}
          className="my-2 list-decimal space-y-1 pl-5 text-[var(--text-primary)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `${blockKey}-ol-${i}-${idx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Markdown table (header | separator | rows)
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());

      const headers = parseRow(lines[i]);
      i += 2; // skip header and separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      elements.push(
        <div
          key={`${blockKey}-tbl-${i}`}
          className="my-3 overflow-x-auto rounded-lg border border-[var(--border-subtle)]"
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-[var(--bg-secondary)]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="border-b border-[var(--border-subtle)] px-3 py-2 font-semibold text-[var(--text-primary)]"
                  >
                    {renderInline(h, `${blockKey}-th-${i}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b border-[var(--border-subtle)] last:border-none"
                >
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3 py-2 text-[var(--text-secondary)]"
                    >
                      {renderInline(
                        row[cIdx] ?? "",
                        `${blockKey}-td-${i}-${rIdx}-${cIdx}`,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,4}\s+|>\s?|[-*+]\s+|\d+\.\s+|(-{3,}|\*{3,}|_{3,})$)/.test(
        lines[i].trim(),
      )
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    elements.push(
      <p key={`${blockKey}-p-${i}`} className="my-1.5 leading-relaxed">
        {paraLines.map((pLine, pIdx) => (
          <Fragment key={pIdx}>
            {pIdx > 0 && <br />}
            {renderInline(pLine, `${blockKey}-p-${i}-${pIdx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return elements;
}

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
  // Split into fenced code blocks and standard markdown blocks
  const segments: Array<
    | { type: "text"; value: string }
    | { type: "code"; language: string; value: string }
  > = [];

  const fenceRegex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null = fenceRegex.exec(content);

  while (match !== null) {
    if (match.index > lastIdx) {
      segments.push({
        type: "text",
        value: content.slice(lastIdx, match.index),
      });
    }
    segments.push({
      type: "code",
      language: match[1] ?? "",
      value: match[2].replace(/\n$/, ""),
    });
    lastIdx = fenceRegex.lastIndex;
    match = fenceRegex.exec(content);
  }

  if (lastIdx < content.length) {
    segments.push({
      type: "text",
      value: content.slice(lastIdx),
    });
  }

  return (
    <div className="space-y-1 text-[14.5px] text-[var(--text-primary)] break-words">
      {segments.map((seg, idx) =>
        seg.type === "code" ? (
          <CodeBlock
            key={`seg-${idx}`}
            language={seg.language}
            code={seg.value}
          />
        ) : (
          <Fragment key={`seg-${idx}`}>
            {renderTextBlocks(seg.value, `seg-${idx}`)}
          </Fragment>
        ),
      )}
    </div>
  );
}
