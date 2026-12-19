'use client';

import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { tokenizeGlossaryText } from '@/lib/glossary-highlighter';
import { parsePayoffMatrixBlock, type PayoffMatrixData } from '@/lib/markdown-builders';
import { preprocessMathText, renderKatexSafe } from '@/lib/math-text';
import { GlossaryTooltip } from '@/components/GlossaryTooltip';

interface MarkdownMathProps {
  content: string;
  className?: string;
  /** When true, highlights first occurrence of each OSN glossary term on plain text nodes only (never inside KaTeX, code, or links). */
  enableGlossary?: boolean;
}

function PayoffMatrixFigure({ data }: { data: PayoffMatrixData }) {
  return (
    <figure className="my-5 overflow-x-auto rounded-[2px] border border-line bg-panel p-4 font-sans not-italic">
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

function renderWithGlossary(
  children: React.ReactNode,
  seenIds: Set<string>,
  keyPrefix: string
): React.ReactNode {
  return React.Children.map(children, (child, idx) => {
    if (typeof child === 'string') {
      const segments = tokenizeGlossaryText(child, seenIds);
      return segments.map((seg, sIdx) =>
        seg.type === 'term' ? (
          <GlossaryTooltip
            key={`${keyPrefix}-${idx}-${sIdx}-${seg.entry.id}`}
            text={seg.text}
            entry={seg.entry}
          />
        ) : (
          <React.Fragment key={`${keyPrefix}-${idx}-${sIdx}`}>{seg.text}</React.Fragment>
        )
      );
    }

    if (React.isValidElement<{ children?: React.ReactNode; className?: string }>(child)) {
      const tag = typeof child.type === 'string' ? child.type : '';
      const cls = child.props.className ?? '';
      if (
        tag === 'code' ||
        tag === 'pre' ||
        tag === 'a' ||
        cls.includes('katex') ||
        cls.includes('math')
      ) {
        return child;
      }

      if (child.props.children !== undefined) {
        return React.cloneElement(child, {
          children: renderWithGlossary(child.props.children, seenIds, `${keyPrefix}-${idx}`),
        });
      }
    }

    return child;
  });
}

function extractRawText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractRawText).join('');
  return '';
}

export function MarkdownMath({
  content,
  className = '',
  enableGlossary = false,
}: MarkdownMathProps) {
  const seenIds = new Set<string>();

  const baseComponents: Components = {
    pre: ({ children }) => {
      const child = React.Children.toArray(children)[0];
      if (
        React.isValidElement<{ className?: string; children?: React.ReactNode }>(child) &&
        typeof child.props.className === 'string'
      ) {
        const cls = child.props.className;
        const rawText = extractRawText(child.props.children);

        if (cls.includes('language-payoff-matrix')) {
          const parsed = parsePayoffMatrixBlock(rawText);
          if (parsed) {
            return <PayoffMatrixFigure data={parsed} />;
          }
        }

        if (cls.includes('math-display')) {
          const rendered = renderKatexSafe(rawText, true);
          if (rendered.ok) {
            return (
              <div
                className="katex-display my-2 overflow-x-auto"
                dangerouslySetInnerHTML={{ __html: rendered.html }}
              />
            );
          }
          return (
            <div className="my-2">
              <code className="math-error-fallback font-mono text-xs px-1 border border-[#C95B4C] text-[#C95B4C]">
                {rawText.trim()}
              </code>
            </div>
          );
        }
      }

      return (
        <pre className="my-3 overflow-x-auto rounded-[2px] border border-line bg-panel p-3 text-xs">
          {children}
        </pre>
      );
    },
    code: ({ className: codeClassName, children }) => {
      const cls = codeClassName ?? '';
      if (cls.includes('math-inline') || cls.includes('math-display')) {
        const rawText = extractRawText(children);
        const displayMode = cls.includes('math-display');
        const rendered = renderKatexSafe(rawText, displayMode);
        if (rendered.ok) {
          return (
            <span
              className={displayMode ? 'katex-display my-2 block overflow-x-auto' : 'inline-math'}
              dangerouslySetInnerHTML={{ __html: rendered.html }}
            />
          );
        }
        return (
          <code className="math-error-fallback font-mono text-xs px-1 border border-[#C95B4C] text-[#C95B4C]">
            {rawText.trim()}
          </code>
        );
      }

      return <code className={codeClassName}>{children}</code>;
    },
    blockquote: ({ children }) => (
      <blockquote className="my-4 border-l-2 border-gold bg-panel/70 px-4 py-3 text-sm text-fg/95 [&>p:last-child]:mb-0">
        {enableGlossary ? renderWithGlossary(children, seenIds, 'bq') : children}
      </blockquote>
    ),
    img: ({ src, alt }) => (
      <figure className="my-4 overflow-hidden rounded-[2px] border border-line bg-panel p-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src ?? ''}
          alt={alt ?? ''}
          loading="lazy"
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

  const components: Components = enableGlossary
    ? {
        ...baseComponents,
        p: ({ children }) => <p>{renderWithGlossary(children, seenIds, 'p')}</p>,
        li: ({ children }) => <li>{renderWithGlossary(children, seenIds, 'li')}</li>,
        td: ({ children }) => <td>{renderWithGlossary(children, seenIds, 'td')}</td>,
        th: ({ children }) => <th>{renderWithGlossary(children, seenIds, 'th')}</th>,
      }
    : baseComponents;

  const { processed: safeContent } = preprocessMathText(content);

  return (
    <div className={`pkc-markdown min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-sm text-fg ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} components={components}>
        {safeContent}
      </ReactMarkdown>
    </div>
  );
}
