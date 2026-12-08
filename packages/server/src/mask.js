export function maskValue(value, rules) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => maskValue(item, rules));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = rules.fields.some((field) => key.toLowerCase().includes(field.toLowerCase()))
        ? '***'
        : maskValue(item, rules);
    }
    return out;
  }
  if (typeof value === 'string') {
    let masked = value;
    for (const pattern of rules.regexes ?? []) {
      masked = masked.replace(new RegExp(pattern, 'g'), '***');
    }
    return masked;
  }
  return value;
}

export function maskStoredBody(body, rules) {
  if (!body || body.type !== 'json' || !body.text) return body;
  try {
    return { ...body, text: JSON.stringify(maskValue(JSON.parse(body.text), rules)) };
  } catch {
    return body;
  }
}
