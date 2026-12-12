export interface PlaceholderGuardResult {
  ok: boolean;
  text: string;
  reason?: 'LEFTOVER_PLACEHOLDER' | 'UNGROUNDED_NUMBER';
  detail?: string;
}

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const WRITTEN_DATE_RE =
  /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?\b/gi;
const YEAR_RE = /\b(?:19|20)\d{2}\b/g;
const CURRENCY_NUMBER_RE =
  /(?:[₹$€£¥]\s*[\d,.]+|[\d,.]+\s*(?:INR|USD|EUR|GBP|JPY|CAD|AUD|SGD|AED)\b)/i;
const PERCENT_NUMBER_RE = /\b\d+(?:\.\d+)?\s*%/;
const ANY_NUMBER_RE = /\b\d[\d,]*(?:\.\d+)?\b/;

/**
 * Replaces {{token}} placeholders with exact server-formatted values and verifies:
 * 1) No unresolved {{...}} placeholders remain.
 * 2) No ungrounded currency amounts, percentages, or numeric figures appear outside
 *    substituted placeholder spans (ignoring ISO dates, written dates, years, and bullet prefixes).
 */
export function applyPlaceholderGuard(
  rawText: string,
  tokenMap: Record<string, string>
): PlaceholderGuardResult {
  const normalizedMap = new Map<string, string>();
  for (const [k, v] of Object.entries(tokenMap)) {
    normalizedMap.set(k.trim().toLowerCase(), v);
  }

  const unsubstitutedSegments: string[] = [];
  let output = '';
  let lastIdx = 0;

  for (const match of rawText.matchAll(PLACEHOLDER_RE)) {
    const matchStart = match.index ?? 0;
    const fullToken = match[0];
    const key = (match[1] ?? '').trim().toLowerCase();

    const before = rawText.slice(lastIdx, matchStart);
    unsubstitutedSegments.push(before);
    output += before;

    const resolved = normalizedMap.get(key);
    if (resolved === undefined) {
      return {
        ok: false,
        text: rawText,
        reason: 'LEFTOVER_PLACEHOLDER',
        detail: `Unknown placeholder ${fullToken}`,
      };
    }

    output += resolved;
    lastIdx = matchStart + fullToken.length;
  }

  const tail = rawText.slice(lastIdx);
  unsubstitutedSegments.push(tail);
  output += tail;

  if (/\{\{|\}\}/.test(output)) {
    return {
      ok: false,
      text: output,
      reason: 'LEFTOVER_PLACEHOLDER',
      detail: 'Malformed or unclosed placeholder braces detected.',
    };
  }

  // Verify unsubstituted text segments contain no raw numeric figures or currency amounts
  for (const seg of unsubstitutedSegments) {
    // Strip markdown ordered list indices at line start (e.g. "1. ")
    const withoutBullets = seg.replace(/(^|\n)\s*\d+\.\s+/g, '$1');
    const withoutDates = withoutBullets
      .replace(ISO_DATE_RE, ' ')
      .replace(WRITTEN_DATE_RE, ' ')
      .replace(YEAR_RE, ' ');

    if (
      CURRENCY_NUMBER_RE.test(withoutDates) ||
      PERCENT_NUMBER_RE.test(withoutDates) ||
      ANY_NUMBER_RE.test(withoutDates)
    ) {
      return {
        ok: false,
        text: output,
        reason: 'UNGROUNDED_NUMBER',
        detail: `Detected ungrounded numeric figure in model text.`,
      };
    }
  }

  return {
    ok: true,
    text: output.trim(),
  };
}
