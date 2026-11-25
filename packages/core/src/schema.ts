/**
 * The JSON Schema subset Downshift validates. Both Chrome's Prompt API
 * (`responseConstraint`) and Gemini (`responseJsonSchema`) accept standard JSON Schema,
 * so adapters can pass these objects through unchanged.
 */
export interface JsonSchema {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: readonly (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Validates `value` against `schema`. Returns a list of errors; empty means valid. */
export function validateSchema(schema: JsonSchema, value: unknown, path = '$'): string[] {
  const errors: string[] = [];
  const actual = typeOf(value);

  const typeOk =
    schema.type === 'integer'
      ? typeof value === 'number' && Number.isInteger(value)
      : schema.type === 'number'
        ? typeof value === 'number' && Number.isFinite(value)
        : actual === schema.type;
  if (!typeOk) return [`${path}: expected ${schema.type}, got ${actual}`];

  if (schema.enum && !schema.enum.includes(value as string | number | boolean)) {
    errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum)
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      errors.push(`${path}: longer than ${schema.maxLength}`);
  }

  if (schema.type === 'array' && schema.items) {
    (value as unknown[]).forEach((item, i) => {
      errors.push(...validateSchema(schema.items!, item, `${path}[${i}]`));
    });
  }

  if (schema.type === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) errors.push(`${path}.${key}: required`);
    }
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties?.[key];
      if (sub) errors.push(...validateSchema(sub, v, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: not allowed`);
    }
  }

  return errors;
}

/**
 * Parses JSON from model output. Small models sometimes wrap JSON in code fences or
 * prose, so if strict parsing fails we try the outermost {...} or [...] span.
 */
export function parseJsonLoose(text: string): { ok: true; value: unknown } | { ok: false } {
  const attempts = [text.trim()];
  const start = text.search(/[[{]/);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (start !== -1 && end > start) attempts.push(text.slice(start, end + 1));
  for (const candidate of attempts) {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      // try the next candidate
    }
  }
  return { ok: false };
}
