export function compileFilterQuery(query: string, filters: Record<string, string>) {
  return [
    query.trim(),
    ...Object.entries(filters).map(([key, value]) => value.trim() ? `${key}:${JSON.stringify(value.trim())}` : '')
  ].filter(Boolean).join(' ')
}
