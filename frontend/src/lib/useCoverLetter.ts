import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { api } from './api'
import type { CoverLetterInput } from './types'

/** Writes a letter piece by piece: `onText` gets the whole text so far. */
export function useCoverLetter(onText: (text: string) => void) {
  const running = useRef<AbortController | null>(null)

  const letter = useMutation({
    mutationFn: async (input: CoverLetterInput) => {
      const controller = new AbortController()
      running.current = controller
      try {
        return await api.writeCoverLetter(input, { signal: controller.signal, onText })
      } catch (error) {
        if (controller.signal.aborted) return null // stopped on purpose: keep what is there
        throw error
      }
    },
  })

  const stop = () => running.current?.abort()

  // Closing the form hangs up, so the model does not go on writing for nobody.
  useEffect(() => () => running.current?.abort(), [])

  return {
    write: letter.mutate,
    stop,
    isWriting: letter.isPending,
    error: letter.error,
    /** Who wrote the last finished letter; null before that, or after it was stopped. */
    provider: letter.data ?? null,
  }
}
