// Suggested Short Names for the collection list. The business writes its customers in the list by a short
// label ("Sam Steve", "Studio 11"), which cannot be derived from the full name by a rule, so the suggestions are
// matched against the labels the business itself supplied in its November sample. A suggestion only pre-fills a
// box on the Short Names screen: nothing is saved until a Manager or DB_Admin reviews and saves it.

/** The labels from the business's sample list. */
export const SUGGESTED_SHORT_NAMES = ['Elohim', 'SreeAmman', 'Infix', 'Studio 11', 'Sana', 'Sam Steve', 'Fresh dairy', 'Joy', 'Dharsha'] as const

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The business's label for this customer when the full name starts with it ("ELOHIM TRANSPORT" -> "Elohim",
 *  "STUDIO 11 - VASA BEAUTY CARE" -> "Studio 11"); null when none fits. The longest matching label wins. */
export function suggestShortName(fullName: string): string | null {
  const name = squash(fullName)
  const matches = SUGGESTED_SHORT_NAMES.filter((label) => name.startsWith(squash(label)))
  if (matches.length === 0) return null
  return matches.sort((a, b) => squash(b).length - squash(a).length)[0]
}

export const SHORT_NAME_MAX_LENGTH = 30
