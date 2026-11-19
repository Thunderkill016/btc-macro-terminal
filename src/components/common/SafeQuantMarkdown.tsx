import React from 'react';

interface SafeQuantMarkdownProps {
  content: string;
}

const LATEX_SYMBOL_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\$\s*\\(?:rightarrow|to)\s*\$/g, '→'],
  [/\$\s*\\leftarrow\s*\$/g, '←'],
  [/\$\s*\\leftrightarrow\s*\$/g, '↔'],
  [/\$\s*\\approx\s*\$/g, '≈'],
  [/\$\s*\\(?:geq|ge)\s*\$/g, '≥'],
  [/\$\s*\\(?:leq|le)\s*\$/g, '≤'],
  [/\$\s*\\neq\s*\$/g, '≠'],
  [/\$\s*\\times\s*\$/g, '×'],
  [/\$\s*\\pm\s*\$/g, '±'],
  [/\$\s*\\cdot\s*\$/g, '·'],
  [/\$\s*\\(?:dots|ldots)\s*\$/g, '…'],
  [/\$\s*\\Delta\s*\$/g, 'Δ'],
  [/\$\s*\\sigma\s*\$/g, 'σ'],
  [/\$\s*\\mu\s*\$/g, 'μ'],
  [/\\rightarrow(?![A-Za-z])/g, '→'],
  [/\\leftarrow(?![A-Za-z])/g, '←'],
  [/\\leftrightarrow(?![A-Za-z])/g, '↔'],
  [/\\approx(?![A-Za-z])/g, '≈'],
  [/\\(?:geq|ge)(?![A-Za-z])/g, '≥'],
  [/\\(?:leq|le)(?![A-Za-z])/g, '≤'],
  [/\\neq(?![A-Za-z])/g, '≠'],
  [/\\times(?![A-Za-z])/g, '×'],
  [/\\pm(?![A-Za-z])/g, '±'],
];

/**
 * Normalizes accidental inline LaTeX math tokens (e.g. `$\rightarrow$`, `\approx`)
 * into clean Unicode symbols without altering currency strings such as `$67,850`.
 */
export function normalizeQuantMarkdownText(rawText: string): string {
  let normalized = rawText;
  for (const [pattern, glyph] of LATEX_SYMBOL_REPLACEMENTS) {
    normalized = normalized.replace(pattern, glyph);
  }
  return normalized;
}

function renderInlineNodes(rawText: string, keyPrefix: string): React.ReactNode[] {
  const text = normalizeQuantMarkdownText(rawText);
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|\*[^*\n]+?\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-[var(--text-primary)]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-indigo-600 dark:text-amber-300 border border-[var(--border-subtle)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic text-[var(--text-secondary)]">
          {token.slice(1, -1)}
        </em>
      );
    }
    idx++;
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * Pure React JSX Markdown renderer — zero dangerouslySetInnerHTML / HTML injection sinks.
 */
export const SafeQuantMarkdown: React.FC<SafeQuantMarkdownProps> = React.memo(({ content }) => {
  if (!content) return null;

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre
          key={`pre-${blockKey++}`}
          className="my-2 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Markdown Table (header row + separator + body rows)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = parseTableCells(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && !isTableSeparatorLine(lines[i])) {
        bodyRows.push(parseTableCells(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl-${blockKey++}`}
          className="my-2 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <table className="w-full text-left text-[11.5px] tabular-nums">
            <thead className="bg-[var(--bg-subtle)] text-[var(--text-primary)] border-b border-[var(--border-subtle)]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="px-2.5 py-1.5 font-semibold align-top whitespace-normal break-words min-w-[72px]"
                  >
                    {renderInlineNodes(h, `th-${blockKey}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-secondary)]">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[var(--bg-subtle)]/60">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-2.5 py-1.5 align-top whitespace-normal break-words min-w-[72px] ${
                        cIdx === 0 ? 'font-medium text-[var(--text-primary)] min-w-[92px]' : ''
                      }`}
                    >
                      {renderInlineNodes(row[cIdx] ?? '', `td-${blockKey}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'text-[14px] font-bold text-[var(--text-primary)] mt-2 mb-1'
          : level === 2
            ? 'text-[13px] font-bold text-indigo-700 dark:text-amber-300 mt-2 mb-1'
            : 'text-[12.5px] font-semibold text-[var(--text-primary)] mt-1.5 mb-0.5';
      blocks.push(
        <div key={`h-${blockKey++}`} className={cls}>
          {renderInlineNodes(text, `h-${blockKey}`)}
        </div>
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul
          key={`ul-${blockKey++}`}
          className="my-1.5 space-y-1 pl-4 list-disc text-[var(--text-secondary)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineNodes(item, `li-${blockKey}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${blockKey++}`}
          className="my-1.5 space-y-1 pl-4 list-decimal text-[var(--text-secondary)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineNodes(item, `oli-${blockKey}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^([#`]|[-*•]\s+|\d+[.)]\s+)/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${blockKey++}`} className="my-1 leading-relaxed text-[var(--text-secondary)]">
        {renderInlineNodes(paraLines.join(' '), `p-${blockKey}`)}
      </p>
    );
  }

  return <div className="space-y-1 text-[12.5px]">{blocks}</div>;
});

SafeQuantMarkdown.displayName = 'SafeQuantMarkdown';
