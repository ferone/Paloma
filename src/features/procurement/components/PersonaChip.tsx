import { PERSONA_LABEL, type Persona } from '@shared/procurement'
import { Chip } from '../../../ui'

/** The asserted demo persona with its honesty chip: the X-Persona header is client-asserted, never authenticated. */
export function PersonaChip({ persona }: { persona: Persona }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-2xs text-muted">
      <span className="text-foreground">{PERSONA_LABEL[persona]}</span>
      <Chip tone="watch" title="Client-asserted persona header (X-Persona). No authentication: in a pilot this is your identity-provider group.">
        Demo persona · not authenticated
      </Chip>
    </span>
  )
}
