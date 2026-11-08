import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './store/query-client'
import { ModulesProvider } from './store/modules-context'
import { SettingsProvider } from './store/settings-context'
import { ThemeProvider } from './app/theme'
import { router } from './app/router'

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        {/* Modules before Settings: the asset in focus is clamped to an enabled module's assets. */}
        <ModulesProvider>
          <SettingsProvider>
            <RouterProvider router={router} />
          </SettingsProvider>
        </ModulesProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
