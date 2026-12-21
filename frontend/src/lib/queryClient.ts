import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { reportFailure, setRecoverHandler } from './reachability'

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: reportFailure }),
  mutationCache: new MutationCache({ onError: reportFailure }),
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: 1,
    },
  },
})

// When the server comes back after the banner, every active page reads fresh data.
setRecoverHandler(() => void queryClient.invalidateQueries())
