'use client';

import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { tokenizeGlossaryText } from '@/lib/glossary-highlighter';
import type { ParsedLatexTable } from '@/lib/latex-table';
import { parsePayoffMatrixBlock, type PayoffMatrixData } from '@/lib/markdown-builders';
import {
  LITERAL_DOLLAR_TOKEN,
  tokenizeMathDocument,
  type MathToken,
} from '@/lib/math-text';
import { createHeadingSlugAllocator } from '@/lib/readables';
import { GlossaryTooltip } from '@/components/GlossaryTooltip';

interface MarkdownMathProps {
  content: string;
  className?: string;
  /** When true, highlights first occurrence of each OSN glossary term on plain text nodes only (never inside KaTeX, code, or links). */
  enableGlossary?: boolean;
  /** When true, assigns deterministic deduplicated anchor IDs & sticky navbar scroll-margin to h2/h3 headings for Table of Contents navigation. */
  enableHeadingAnchors?: boolean;
  /** Internal flag for inline cell rendering inside parsed LaTeX tables. */
  inline?: boolean;
}

const PLACEHOLDER_SPLIT_RE =
  /(%%LITERAL_DOLLAR%%|%%MATH_INLINE_\d+%%|%%MATH_DISPLAY_\d+%%|%%LATEX_TABLE_\d+%%)/g;

function PayoffMatrixFigure({ data }: { data: PayoffMatrixData }) {
  return (
    <figure className="my-5 overflow-x-auto peak-scrollbar rounded-[2px] border border-line bg-panel p-4 font-sans not-italic">
      {data.title && (
        <figcaption className="mb-3 font-serif text-sm font-medium text-fg">
          {data.title}
        </figcaption>
      )}
      <table className="w-full min-w-[300px] border-collapse text-xs">
        <thead>
          <tr>
            <th
              colSpan={2}
              className="border-b border-r border-line bg-panel-alt/50 px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle"
            >
              {data.player1} \ {data.player2}
            </th>
            <th
              colSpan={2}
              className="border-b border-line bg-panel-alt/50 px-3 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-gold"
            >
              {data.player2}
            </th>
          </tr>
          <tr>
            <th className="w-24 border-b border-line px-2 py-2" />
            <th className="w-28 border-b border-r border-line px-3 py-2" />
            <th className="border-b border-r border-line px-3 py-2 text-center font-medium text-fg">
              {data.p2Strategies[0]}
            </th>
            <th className="border-b border-line px-3 py-2 text-center font-medium text-fg">
              {data.p2Strategies[1]}
            </th>
          </tr>
        </thead>
        <tbody>
          {[0, 1].map((rowIdx) => (
            <tr key={rowIdx}>
              {rowIdx === 0 && (
                <th
                  rowSpan={2}
                  className="border-r border-line bg-panel-alt/30 px-3 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-muted"
                >
                  {data.player1}
                </th>
              )}
              <th className="border-b border-r border-line px-3 py-3 text-left font-medium text-fg last:border-b-0">
                {data.p1Strategies[rowIdx]}
              </th>
              {[0, 1].map((colIdx) => {
                const pair = data.cells[rowIdx][colIdx];
                return (
                  <td
                    key={colIdx}
                    className={`mono tabular-nums border-b border-line px-4 py-3 text-center text-sm ${
                      colIdx === 0 ? 'border-r' : ''
                    } ${rowIdx === 1 ? 'border-b-0' : ''}`}
                  >
                    <span className="font-semibold text-fg">{pair.p1}</span>
                    <span className="mx-1 text-subtle">,</span>
                    <span className="font-semibold text-gold">{pair.p2}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2.5 flex items-center justify-end gap-3 text-[10px] uppercase tracking-[0.1em] text-subtle">
        <span>
          (<strong className="font-semibold text-fg">{data.player1}</strong>,{' '}
          <strong className="font-semibold text-gold">{data.player2}</strong>)
        </span>
      </div>
    </figure>
  );
}

function LatexTableFigure({ table }: { table: ParsedLatexTable }) {
  return (
    <figure className="my-4 w-full font-sans not-italic">
      {table.caption && (
        <figcaption className="mb-2 text-xs font-medium opacity-80">
          <MarkdownMath content={table.caption} inline className="text-xs leading-snug" />
        </figcaption>
      )}
      <div className="w-full overflow-x-auto peak-scrollbar rounded-[2px] border border-line bg-panel/40">
        <table className="w-full border-collapse text-left text-sm">
          {table.headers.length > 0 && (
            <thead>
              <tr className="border-b border-line bg-panel-alt/45">
                {table.headers.map((headerCell, hIdx) => (
                  <th
                    key={hIdx}
                    className="border-r border-line/70 px-3 py-2 text-left text-xs font-semibold text-fg last:border-r-0"
                  >
                    <MarkdownMath
                      content={headerCell}
                      inline
                      className="font-sans text-xs leading-snug [&>p]:mb-0"
                    />
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {table.rows.map((row, rIdx) => (
              <tr key={rIdx} className="border-b border-line/70 last:border-b-0">
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className="border-r border-line/60 px-3 py-2 align-top text-sm text-fg last:border-r-0"
                  >
                    <MarkdownMath
                      content={cell}
                      inline
                      className="text-sm leading-relaxed [&>p]:mb-0"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function extractRawText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractRawText).join('');
  return '';
}

function renderPlainTextSegment(
  text: string,
  enableGlossary: boolean,
  seenIds: Set<string>,
  keyPrefix: string
): React.ReactNode {
  if (!enableGlossary || !text) return text;
  const segments = tokenizeGlossaryText(text, seenIds);
  return segments.map((seg, sIdx) =>
    seg.type === 'term' ? (
      <GlossaryTooltip
        key={`${keyPrefix}-g-${sIdx}-${seg.entry.id}`}
        text={seg.text}
        entry={seg.entry}
      />
    ) : (
      <React.Fragment key={`${keyPrefix}-t-${sIdx}`}>{seg.text}</React.Fragment>
    )
  );
}

function resolveTokensInChildren(
  children: React.ReactNode,
  mathMap: Map<string, MathToken>,
  tables: ParsedLatexTable[],
  enableGlossary: boolean,
  seenIds: Set<string>,
  keyPrefix: string
): React.ReactNode {
  return React.Children.map(children, (child, idx) => {
    if (typeof child === 'string') {
      if (!child.includes('%%')) {
        return renderPlainTextSegment(child, enableGlossary, seenIds, `${keyPrefix}-${idx}`);
      }

      const parts = child.split(PLACEHOLDER_SPLIT_RE);
      return parts.map((part, pIdx) => {
        if (!part) return null;
        if (part === LITERAL_DOLLAR_TOKEN) {
          return <React.Fragment key={`${keyPrefix}-${idx}-${pIdx}`}>$</React.Fragment>;
        }
        const mathTok = mathMap.get(part);
        if (mathTok) {
          if (mathTok.displayMode) {
            return (
              <div
                key={`${keyPrefix}-${idx}-${pIdx}`}
                className="katex-display peak-scrollbar my-2 overflow-x-auto"
                dangerouslySetInnerHTML={{ __html: mathTok.html }}
              />
            );
          }
          // Inline math: strictly NO `overflow-x-auto` and NO `.katex-display` wrapper
          return (
            <span
              key={`${keyPrefix}-${idx}-${pIdx}`}
              className="inline-math"
              dangerouslySetInnerHTML={{ __html: mathTok.html }}
            />
          );
        }
        const tableMatch = /^%%LATEX_TABLE_(\d+)%%$/.exec(part);
        if (tableMatch) {
          const tbl = tables[Number(tableMatch[1])];
          if (tbl) {
            return <LatexTableFigure key={`${keyPrefix}-${idx}-${pIdx}`} table={tbl} />;
          }
        }
        return (
          <React.Fragment key={`${keyPrefix}-${idx}-${pIdx}`}>
            {renderPlainTextSegment(part, enableGlossary, seenIds, `${keyPrefix}-${idx}-${pIdx}`)}
          </React.Fragment>
        );
      });
    }

    if (React.isValidElement<{ children?: React.ReactNode; className?: string }>(child)) {
      const tag = typeof child.type === 'string' ? child.type : '';
      const cls = child.props.className ?? '';
      if (tag === 'code' || tag === 'pre' || cls.includes('katex') || cls.includes('inline-math')) {
        return child;
      }

      if (child.props.children !== undefined) {
        return React.cloneElement(child, {
          children: resolveTokensInChildren(
            child.props.children,
            mathMap,
            tables,
            tag === 'a' ? false : enableGlossary,
            seenIds,
            `${keyPrefix}-${idx}`
          ),
        });
      }
    }

    return child;
  });
}

export function MarkdownMath({
  content,
  className = '',
  enableGlossary = false,
  enableHeadingAnchors = false,
  inline = false,
}: MarkdownMathProps) {
  const seenIds = new Set<string>();
  const allocateHeadingId = enableHeadingAnchors ? createHeadingSlugAllocator() : null;
  const doc = tokenizeMathDocument(content);
  const mathMap = new Map<string, MathToken>();
  for (const tok of doc.mathTokens) {
    mathMap.set(tok.id, tok);
  }

  const resolve = (children: React.ReactNode, prefix: string, allowGlossary = enableGlossary) =>
    resolveTokensInChildren(children, mathMap, doc.tables, allowGlossary, seenIds, prefix);

  const components: Components = {
    p: ({ children }) => {
      // Unwrap standalone block placeholders (`%%LATEX_TABLE_N%%` or `%%MATH_DISPLAY_N%%`)
      // so we never render `<figure>` or `<div class="katex-display">` inside `<p>`.
      const arr = React.Children.toArray(children);
      if (arr.length === 1 && typeof arr[0] === 'string') {
        const trimmed = arr[0].trim();
        const tblMatch = /^%%LATEX_TABLE_(\d+)%%$/.exec(trimmed);
        if (tblMatch) {
          const tbl = doc.tables[Number(tblMatch[1])];
          if (tbl) return <LatexTableFigure table={tbl} />;
        }
        const dispTok = mathMap.get(trimmed);
        if (dispTok && dispTok.displayMode) {
          return (
            <div
              className="katex-display peak-scrollbar my-2 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: dispTok.html }}
            />
          );
        }
      }

      if (inline) {
        return <span>{resolve(children, 'p-in')}</span>;
      }
      return <p>{resolve(children, 'p')}</p>;
    },
    li: ({ children }) => <li>{resolve(children, 'li')}</li>,
    td: ({ children }) => <td>{resolve(children, 'td')}</td>,
    th: ({ children }) => <th>{resolve(children, 'th')}</th>,
    strong: ({ children }) => <strong>{resolve(children, 'strong')}</strong>,
    em: ({ children }) => <em>{resolve(children, 'em')}</em>,
    del: ({ children }) => <del>{resolve(children, 'del')}</del>,
    h1: ({ children }) => <h1>{resolve(children, 'h1', false)}</h1>,
    h2: ({ children }) => {
      const headingId = allocateHeadingId ? allocateHeadingId(extractRawText(children)) : undefined;
      return (
        <h2
          id={headingId}
          className={headingId ? 'scroll-mt-[calc(var(--navbar-height)+1.25rem)]' : undefined}
        >
          {resolve(children, 'h2', false)}
        </h2>
      );
    },
    h3: ({ children }) => {
      const headingId = allocateHeadingId ? allocateHeadingId(extractRawText(children)) : undefined;
      return (
        <h3
          id={headingId}
          className={headingId ? 'scroll-mt-[calc(var(--navbar-height)+1.25rem)]' : undefined}
        >
          {resolve(children, 'h3', false)}
        </h3>
      );
    },
    h4: ({ children }) => <h4>{resolve(children, 'h4', false)}</h4>,
    a: ({ href, children }) => (
      <a href={href} className="underline hover:text-gold">
        {resolve(children, 'a', false)}
      </a>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-4 border-l-2 border-gold bg-panel/70 px-4 py-3 text-sm text-fg/95 [&>p:last-child]:mb-0">
        {resolve(children, 'bq')}
      </blockquote>
    ),
    table: ({ children }) => (
      <div className="peak-scrollbar my-4 w-full max-w-full overflow-x-auto rounded-[2px] border border-line bg-panel/40">
        <table>{children}</table>
      </div>
    ),
    pre: ({ children }) => {
      const child = React.Children.toArray(children)[0];
      if (
        React.isValidElement<{ className?: string; children?: React.ReactNode }>(child) &&
        typeof child.props.className === 'string' &&
        child.props.className.includes('language-payoff-matrix')
      ) {
        const parsed = parsePayoffMatrixBlock(extractRawText(child.props.children));
        if (parsed) {
          return <PayoffMatrixFigure data={parsed} />;
        }
      }

      return (
        <pre className="peak-scrollbar my-3 overflow-x-auto rounded-[2px] border border-line bg-panel p-3 text-xs">
          {children}
        </pre>
      );
    },
    code: ({ className: codeClassName, children }) => (
      <code className={codeClassName}>{children}</code>
    ),
    img: ({ src, alt }) => (
      <figure className="my-4 overflow-hidden rounded-[2px] border border-line bg-panel p-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src ?? ''}
          alt={alt ?? ''}
          loading="lazy"
          decoding="async"
          className="mx-auto max-h-96 w-auto max-w-full object-contain"
        />
        {alt && (
          <figcaption className="mt-2 border-t border-line/60 pt-1.5 text-center font-sans text-[11px] text-muted">
            {alt}
          </figcaption>
        )}
      </figure>
    ),
  };

  if (inline) {
    return (
      <span className={`pkc-markdown inline min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-fg ${className}`}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {doc.markdown}
        </ReactMarkdown>
      </span>
    );
  }

  return (
    <div
      className={`pkc-markdown min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-sm text-fg ${className}`}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {doc.markdown}
      </ReactMarkdown>
    </div>
  );
}
