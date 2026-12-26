export function parsePropertyInput(oldValue: unknown, input: string): { ok: true; value: unknown } | { ok: false; error: string } {
  if (typeof oldValue === 'string') return { ok: true, value: input };
  if (typeof oldValue === 'number') {
    const n = Number(input);
    return input.trim() && Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: 'عدد معتبر وارد کنید.' };
  }
  if (typeof oldValue === 'boolean') {
    if (input.trim() === 'true' || input.trim() === 'false') return { ok: true, value: input.trim() === 'true' };
    return { ok: false, error: 'مقدار باید true یا false باشد.' };
  }
  try {
    const value: unknown = JSON.parse(input);
    if (oldValue === null ? value !== null : (Array.isArray(oldValue) ? !Array.isArray(value) : !value || typeof value !== 'object' || Array.isArray(value)))
      return { ok: false, error: 'نوع مقدار JSON معتبر نیست.' };
    return { ok: true, value };
  } catch { return { ok: false, error: 'JSON معتبر وارد کنید.' }; }
}

export function finishPropertyEdit(targetId: string, selectedId: string | null, oldValue: unknown, input: string, cancelled = false) {
  if (cancelled || targetId !== selectedId) return { changed: false as const, value: oldValue };
  const parsed = parsePropertyInput(oldValue, input);
  if (!parsed.ok) return { changed: false as const, value: oldValue, error: parsed.error };
  return { changed: JSON.stringify(oldValue) !== JSON.stringify(parsed.value), value: parsed.value };
}

export function propertyText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
}
