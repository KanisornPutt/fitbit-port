import { useQuery } from '@tanstack/react-query'
import { fetchJournalOptions } from '../../lib/api'

/** The vocabulary comes from the server and is cached for the session. */
export function useJournalOptions() {
  const query = useQuery({ queryKey: ['journal-options'], queryFn: fetchJournalOptions, staleTime: Infinity })
  return { options: query.data ?? null, isLoading: query.isLoading, isError: query.isError }
}
