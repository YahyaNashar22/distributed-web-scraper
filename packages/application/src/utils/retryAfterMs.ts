export function retryAfterMs(
  value: string | undefined,
  now = Date.now(),
): number {
  if (!value) return 0;
  const seconds = Number(value);
  return Math.max(
    0,
    Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now || 0,
  );
}
