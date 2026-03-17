/**
 * Extract #tags from message text.
 *
 * Tags are words starting with # that appear at word boundaries (not mid-word).
 * Returns the cleaned message with tags removed and extra whitespace trimmed,
 * plus an array of unique lowercase tags without the # prefix.
 */
export function parseTags(text: string): { message: string; tags: string[] } {
  const tagPattern = /(?:^|\s)#([\w-]+)/g;
  const tags: string[] = [];
  const seen = new Set<string>();

  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(text)) !== null) {
    const tag = match[1].toLowerCase();
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }

  // Remove the tags from the message
  const message = text
    .replace(/(?:^|\s)#[\w-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return { message, tags };
}
