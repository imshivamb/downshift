/**
 * Personal details in a customer message: a phone number, an email address or a postal
 * address. With the privacy pin on, such messages are answered on this laptop only and
 * never sent to the cloud.
 */

const PHONE = /(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/;
const EMAIL = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/;
/** A 6-digit Indian PIN code next to address words, or house/flat/street wording. */
const PIN_CODE = /\b[1-9]\d{2}\s?\d{3}\b/;
const ADDRESS_WORDS =
  /\b(flat|house|h\.?\s?no|plot|apartment|apt|tower|floor|street|st\.|road|rd\.|lane|nagar|colony|sector|block|layout|cross|main road|landmark|near)\b|मकान|गली|नगर/i;

export type PersonalDetail = 'phone number' | 'email address' | 'address';

export function personalDetails(text: string): PersonalDetail[] {
  const found: PersonalDetail[] = [];
  if (PHONE.test(text)) found.push('phone number');
  if (EMAIL.test(text)) found.push('email address');
  const words = text.match(new RegExp(ADDRESS_WORDS.source, 'gi'))?.length ?? 0;
  if ((PIN_CODE.test(text) && words >= 1) || words >= 3) found.push('address');
  return found;
}
