// Ported from the Django validators/serializers; error messages mirror DRF's.

const HTML_TAG_RE = /<[^>]+>/;
const DANGEROUS_PROTOCOL_RE = /(?:javascript|data|vbscript)\s*:/i;
const HOSTNAME_RE = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\]|(?:[a-z0-9¡-￿](?:[a-z0-9¡-￿-]{0,61}[a-z0-9¡-￿])?\.)+(?:[a-z¡-￿-]{2,63}|xn--[a-z0-9]{1,59})\.?)$/i;

export type FieldErrors = Record<string, unknown>;

export class ValidationError extends Error {
  constructor(public readonly errors: FieldErrors) {
    super('Validation failed');
  }
}

export function validateMarkdown(value: string): string | null {
  if (HTML_TAG_RE.test(value)) {
    return 'Markdown content cannot contain raw HTML tags.';
  }
  if (DANGEROUS_PROTOCOL_RE.test(value)) {
    return 'Markdown content includes a blocked URL protocol.';
  }
  return null;
}

export function isValidHttpUrl(value: string): boolean {
  if (/\s/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && HOSTNAME_RE.test(decodeURIComponent(url.hostname));
  } catch {
    return false;
  }
}

function validateUrlList(
  values: unknown,
  { label, notList, notString, invalid, max }: { label: string; notList: string; notString: string; invalid: string; max?: number },
): Record<string, string> | null {
  if (!Array.isArray(values)) {
    return { [label]: notList };
  }
  if (max !== undefined && values.length > max) {
    return { [label]: `You can attach at most ${max} images per item.` };
  }
  for (const value of values) {
    if (typeof value !== 'string') {
      return { [label]: notString };
    }
    if (DANGEROUS_PROTOCOL_RE.test(value)) {
      return { [label]: 'Blocked URL protocol detected.' };
    }
    if (!isValidHttpUrl(value)) {
      return { [label]: `${invalid}: ${value}` };
    }
  }
  return null;
}

export function validateMetadata(value: unknown): { value?: Record<string, unknown>; error?: unknown } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: ['Metadata must be a JSON object.'] };
  }
  const metadata = value as Record<string, unknown>;
  if (metadata.links !== undefined && metadata.links !== null) {
    const error = validateUrlList(metadata.links, {
      label: 'links',
      notList: 'Links must be a list.',
      notString: 'Each link must be a string URL.',
      invalid: 'Invalid URL',
    });
    if (error) return { error };
  }
  if (metadata.images !== undefined && metadata.images !== null) {
    const error = validateUrlList(metadata.images, {
      label: 'images',
      notList: 'Images must be a list.',
      notString: 'Each image must be a string URL.',
      invalid: 'Invalid image URL',
      max: 5,
    });
    if (error) return { error };
  }
  return { value: metadata };
}

/** DRF CharField semantics: trims whitespace, rejects null/non-strings, enforces blank/max_length. */
export function charField(
  input: Record<string, unknown>,
  name: string,
  errors: FieldErrors,
  { required = false, allowBlank = false, maxLength }: { required?: boolean; allowBlank?: boolean; maxLength?: number },
): string | undefined {
  if (!(name in input)) {
    if (required) errors[name] = ['This field is required.'];
    return undefined;
  }
  const raw = input[name];
  if (raw === null) {
    errors[name] = ['This field may not be null.'];
    return undefined;
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    errors[name] = ['Not a valid string.'];
    return undefined;
  }
  const value = String(raw).trim();
  if (!value && !allowBlank) {
    errors[name] = ['This field may not be blank.'];
    return undefined;
  }
  if (maxLength !== undefined && value.length > maxLength) {
    errors[name] = [`Ensure this field has no more than ${maxLength} characters.`];
    return undefined;
  }
  return value;
}

const TRUE_VALUES = new Set<unknown>([true, 1, '1', 'true', 'True', 'TRUE', 'yes', 'Yes', 'on', 'On', 't', 'T', 'y', 'Y']);
const FALSE_VALUES = new Set<unknown>([false, 0, '0', 'false', 'False', 'FALSE', 'no', 'No', 'off', 'Off', 'f', 'F', 'n', 'N']);

export function booleanField(input: Record<string, unknown>, name: string, errors: FieldErrors): boolean | undefined {
  if (!(name in input)) {
    return undefined;
  }
  const raw = input[name];
  if (TRUE_VALUES.has(raw)) return true;
  if (FALSE_VALUES.has(raw)) return false;
  errors[name] = ['Must be a valid boolean.'];
  return undefined;
}
