'use client';

import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { tokenizeGlossaryText } from '@/lib/glossary-highlighter';
import { GlossaryTooltip } from '@/components/GlossaryTooltip';

interface MarkdownMathProps {
  content: string;
  className?: string;
  /** When true, highlights first occurrence of each OSN glossary term on plain text nodes only (never inside KaTeX, code, or links). */
  enableGlossary?: boolean;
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
      // Strictly skip math spans (KaTeX), code blocks, inline code, and links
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

export function MarkdownMath({
  content,
  className = '',
  enableGlossary = false,
}: MarkdownMathProps) {
  // Fresh per-render Set guarantees deterministic first-occurrence-only highlighting
  const seenIds = new Set<string>();

  const components: Components | undefined = enableGlossary
    ? {
        p: ({ children }) => <p>{renderWithGlossary(children, seenIds, 'p')}</p>,
        li: ({ children }) => <li>{renderWithGlossary(children, seenIds, 'li')}</li>,
        td: ({ children }) => <td>{renderWithGlossary(children, seenIds, 'td')}</td>,
        th: ({ children }) => <th>{renderWithGlossary(children, seenIds, 'th')}</th>,
        blockquote: ({ children }) => (
          <blockquote>{renderWithGlossary(children, seenIds, 'bq')}</blockquote>
        ),
      }
    : undefined;

  return (
    <div className={`pkc-markdown text-sm text-fg ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
