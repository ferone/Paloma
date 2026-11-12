import { Fragment, type ReactNode } from 'react'
import { fillGlossary, glossaryEntry } from '@shared/glossary'
import { Explainer } from './Explainer'

// The shared glossary on a page. Its text lives in shared/glossary.ts (one source with the AI
// assistant): plain language first, then the exact rule the engine applies. renderGlossary draws a
// body's markup subset; GlossaryExplainer is the "How to read this" block of one entry (the Quant
// Lab's explainers, re-exported from src/features/quant/components/glossary.tsx); the procurement
// pages' "Terms on this page" renders the same bodies. Import this file by its path, not through
// the ui barrel: the barrel is in the app's entry chunk, and re-exporting this file there would put
// the whole glossary and the procurement contracts it reads in every page's first download
// (measured at about 108 KB on 2026-11-12).

/** Inline markup of glossary bodies: **bold** and *italic*. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>
    return <Fragment key={i}>{part}</Fragment>
  })
}

/** Paragraphs (blank-line separated) and "- " bullet lists of a glossary body. */
// eslint-disable-next-line react-refresh/only-export-components
export function renderGlossary(body: string): ReactNode {
  return body.split(/\n\n+/).map((block, i) => {
    const lines = block.split('\n')
    if (lines.every((l) => l.startsWith('- ')))
      return (
        <ul key={i} className="list-disc space-y-1 pl-4">
          {lines.map((l, j) => (
            <li key={j}>{inline(l.slice(2))}</li>
          ))}
        </ul>
      )
    return <p key={i}>{inline(block)}</p>
  })
}

/** Explainer rendered from one glossary entry (template placeholders filled from `vars`). */
export function GlossaryExplainer({ id, vars }: { id: string; vars?: Record<string, string> }) {
  const e = glossaryEntry(id)
  return (
    <Explainer title={fillGlossary(e.title ?? e.term, vars)} ask={e.term}>
      {renderGlossary(fillGlossary(e.body, vars))}
    </Explainer>
  )
}
