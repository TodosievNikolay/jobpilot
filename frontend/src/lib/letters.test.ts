import { describe, expect, it } from 'vitest'
import { guessLanguage, letterNote } from './letters'
import { SAMPLE_POSTING } from './sample'

describe('guessLanguage', () => {
  it.each([
    ['', 'en'],
    ['12 345 !!!', 'en'],
    [SAMPLE_POSTING, 'en'],
    ['We are hiring a Python developer for our office in Wrocław or Łódź, Poland.', 'en'],
    ['Szukamy programisty Python. Wymagania: znajomość baz danych, chęć do nauki, język angielski.', 'pl'],
    ['Шукаємо Python розробника. Вимоги: досвід із FastAPI, бажання вчитися.', 'uk'],
    ['Ищем Python разработчика. Требования: опыт работы с FastAPI, желание учиться.', 'ru'],
  ])('%s → %s', (text, language) => {
    expect(guessLanguage(text)).toBe(language)
  })
})

describe('letterNote', () => {
  it('says who wrote the letter', () => {
    expect(letterNote('anthropic:claude-haiku-5-5')).toContain('Claude (claude-haiku-5-5)')
    expect(letterNote('template')).toMatch(/from a template/)
    expect(letterNote('template-fallback')).toMatch(/unavailable/)
  })
})
