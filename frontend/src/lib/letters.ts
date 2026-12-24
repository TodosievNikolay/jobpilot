import type { LetterLanguage } from './types'

export const LETTER_LANGUAGES: Record<LetterLanguage, string> = {
  en: 'English',
  pl: 'Polish',
  uk: 'Ukrainian',
  ru: 'Russian',
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0

/** The language a posting is written in, as a first choice for the letter that answers it. */
export function guessLanguage(text: string): LetterLanguage {
  const letters = count(text, /\p{L}/gu)
  if (letters === 0) return 'en'
  if (count(text, /\p{Script=Cyrillic}/gu) / letters > 0.3) {
    return count(text, /[іїєґ]/giu) > count(text, /[ыэъё]/giu) ? 'uk' : 'ru'
  }
  // Lowercase words only: names such as "Wrocław" also appear in English postings.
  const words = text.match(/\p{L}+/gu) ?? []
  const polish = words.filter((word) => /^\p{Ll}/u.test(word) && /[ąćęłńśźż]/u.test(word))
  return polish.length / words.length > 0.05 ? 'pl' : 'en'
}

export function letterNote(provider: string): string {
  if (provider === 'template') return 'Filled in from a template and your profile.'
  if (provider === 'template-fallback')
    return 'The AI service was unavailable, so a template was used instead.'
  const writer = provider.startsWith('anthropic:') ? `Claude (${provider.slice(10)})` : provider
  return `Written by ${writer}. Check every fact before you send it.`
}
