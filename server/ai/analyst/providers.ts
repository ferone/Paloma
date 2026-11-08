import type { AssetId } from '../../../shared/universe.js'
import type { ContextBlock } from '../context.js'

// Trusted server blocks for route sections the ai domain does not know about.
// A domain registers its provider when its router module is imported (which
// server/routes/index.ts does before the first request), e.g.
// registerBlockProvider('procurement', procurementBlocks). Both the assistant
// (chat) and the analyst (page readings) consult the registry.

export type BlockProvider = (route: string, asset: AssetId) => ContextBlock[]

const PROVIDERS = new Map<string, BlockProvider>()

export function registerBlockProvider(section: string, provider: BlockProvider): void {
  PROVIDERS.set(section, provider)
}

export function providerFor(section: string): BlockProvider | undefined {
  return PROVIDERS.get(section)
}

/** Test hook. */
export function __resetProvidersForTests(): void {
  PROVIDERS.clear()
}
