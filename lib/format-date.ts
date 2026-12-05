/**
 * Unambiguous Date Formatting (Part A8)
 * EN: "2 Dec 2026"
 * HI: "2 दिस॰ 2026" (short unambiguous month in Devanagari, zero mixed English)
 */

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HI_MONTHS = [
  'जन॰',
  'फ़र॰',
  'मार्च',
  'अप्रै॰',
  'मई',
  'जून',
  'जुल॰',
  'अग॰',
  'सित॰',
  'अक्टू॰',
  'नव॰',
  'दिस॰',
];

export function formatUnambiguousDate(
  input: string | Date | number | null | undefined,
  language: 'en' | 'hi'
): string {
  if (!input) return '—';
  let d: Date;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const [y, m, dayNum] = input.trim().split('-').map(Number);
    d = new Date(y, m - 1, dayNum);
  } else {
    d = input instanceof Date ? input : new Date(input);
  }
  if (Number.isNaN(d.getTime())) return '—';
  const day = d.getDate();
  const monthIdx = d.getMonth();
  const year = d.getFullYear();
  const monthLabel = language === 'hi' ? HI_MONTHS[monthIdx] : EN_MONTHS[monthIdx];
  return `${day} ${monthLabel} ${year}`;
}
