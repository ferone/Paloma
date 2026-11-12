import { useState } from 'react'
import { RiQuestionAnswerLine } from 'react-icons/ri'
import { useLocation } from 'react-router-dom'
import { GENERIC_VARS, fillGlossary, glossaryForPage, procurementPageOf, type GlossaryEntry } from '@shared/glossary'
import { renderGlossary } from '../../../ui/Glossary'
import { askPrompt, useAssistant } from '../../assistant/context'

// "Terms on this page": the shared glossary's entries for the procurement page in view, under the
// page's content and above the AI analyst (mounted once in ProcurementLayout). Decisions: (1) the
// page is the pathname's base path and an entry is listed when its `pages` name it exactly
// (glossaryForPage), in glossary order, so a tab shows its page's terms; (2) two levels of native
// <details> — the list, then each term (its name and one-line definition) opening to the body the
// Quant Lab's explainers render — so everything is reachable and operable by keyboard with no
// script of its own; (3) what a closed disclosure holds is not rendered at all (each one tracks its
// own open state through onToggle), so the page's own text is never doubled in the document while
// the list is closed; (4) quiet and out of print: small muted type, one rule between terms, no-print.

function Term({ entry }: { entry: GlossaryEntry }) {
  const [open, setOpen] = useState(false)
  const assistant = useAssistant()
  return (
    <li>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="group/term">
        <summary className="flex cursor-pointer select-none list-none gap-1.5 py-1.5 hover:text-foreground pointer-coarse:py-2.5 [&::-webkit-details-marker]:hidden">
          <span className="inline-block shrink-0 text-faint transition-transform group-open/term:rotate-90" aria-hidden>
            ›
          </span>
          <span className="min-w-0">
            <span className="font-medium text-foreground">{entry.term}</span>
            <span className="text-muted"> — {fillGlossary(entry.short, GENERIC_VARS)}</span>
          </span>
        </summary>
        {open && (
          <div className="space-y-2 pb-3 pl-4 leading-relaxed text-muted wrap-break-word">
            {renderGlossary(fillGlossary(entry.body, GENERIC_VARS))}
            {assistant && (
              <button type="button" onClick={() => assistant.open(askPrompt(entry.term))} className="inline-flex items-center gap-1 text-2xs text-faint transition-colors hover:text-brand pointer-coarse:py-2">
                <RiQuestionAnswerLine size={12} aria-hidden />
                Ask about this
              </button>
            )}
          </div>
        )}
      </details>
    </li>
  )
}

/** The terms of the procurement page in view, collapsed; nothing outside the section or on a page with no term. */
export function PageGlossary() {
  const page = procurementPageOf(useLocation().pathname)
  const entries = page ? glossaryForPage(page) : []
  const [open, setOpen] = useState(false)
  if (entries.length === 0) return null
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="no-print group mt-6 rounded-md border border-border bg-surface-2/50 text-xs">
      <summary className="cursor-pointer select-none list-none px-3 py-2 text-muted hover:text-foreground pointer-coarse:py-3 [&::-webkit-details-marker]:hidden">
        <span className="mr-1.5 inline-block transition-transform group-open:rotate-90" aria-hidden>
          ›
        </span>
        Terms on this page (<span className="num">{entries.length}</span>)
      </summary>
      {open && (
        <ul aria-label="Terms on this page" className="divide-y divide-border/60 px-3 pb-2">
          {entries.map((e) => (
            <Term key={e.id} entry={e} />
          ))}
        </ul>
      )}
    </details>
  )
}
