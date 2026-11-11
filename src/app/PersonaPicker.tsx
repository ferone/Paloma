import { useId } from 'react'
import { PERSONAS, PERSONA_LABEL, isPersona } from '@shared/procurement'
import { Chip } from '../ui'
import { usePersona, useSetPersona } from '../features/procurement/hooks'

// The demo persona control of the top bar (the TopBar mounts it only under /procurement with the
// module on; the Book page may mount it inline). A native select, because the five roles need no
// colour or grouping, beside the honesty chip: the persona is a client-asserted header, nobody is
// authenticated. The select already names the persona, so the chip carries the caveat only (the
// in-page PersonaChip prints both). The caveat stays visible at every width: below md the chip
// shortens to "Demo" so the bar still fits a phone, and the full caveat describes the select for
// assistive technology at every size. The select is not capped in width (its widest label, "Head
// of Procurement", would clip); the bar wraps its controls on phones anyway.

const CAVEAT = 'Client-asserted persona header (X-Persona). No authentication: in a pilot this is your identity-provider group.'

export function PersonaPicker() {
  const persona = usePersona()
  const setPersona = useSetPersona()
  const id = useId()
  const descId = `${id}-caveat`
  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor={id} className="sr-only">
        Demo persona
      </label>
      <select
        id={id}
        value={persona}
        aria-describedby={descId}
        onChange={(e) => {
          const v = e.target.value
          if (isPersona(v)) setPersona(v)
        }}
        className="h-7 rounded-md border border-border bg-surface-2 pl-2 pr-6 text-xs font-medium text-foreground transition-colors hover:border-border-strong focus:border-brand focus:outline-none pointer-coarse:h-10"
      >
        {PERSONAS.map((p) => (
          <option key={p} value={p}>
            {PERSONA_LABEL[p]}
          </option>
        ))}
      </select>
      <span id={descId} className="sr-only">
        Demo persona · not authenticated. {CAVEAT}
      </span>
      <Chip tone="watch" title={CAVEAT}>
        <span className="md:hidden">Demo</span>
        <span className="hidden md:inline">Demo persona · not authenticated</span>
      </Chip>
    </div>
  )
}
