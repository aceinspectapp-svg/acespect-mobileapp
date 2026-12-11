/**
 * The office passed this inspection to another inspector ("Send to…" on the review page): the server answers 409 WITH_OTHER_INSPECTOR to
 * every save, submit or finalize from this phone. That never changes by trying again, so the background save stops, a queued submission is
 * marked as final (kept on the phone, never retried), and the phone says so. Same file in acespect-mobile and acespect-ios.
 */
export const WITH_OTHER_INSPECTOR = 'WITH_OTHER_INSPECTOR';
export const WITH_OTHER_INSPECTOR_MESSAGE = 'This inspection was passed to another inspector.';

export function isWithOtherInspector(err: unknown): boolean {
  const res = (err as { response?: { status?: number; data?: { error?: { code?: string } } } } | null)?.response;
  return res?.status === 409 && res.data?.error?.code === WITH_OTHER_INSPECTOR;
}
