/**
 * Who is signed in on this phone, for the parts of the app that keep work on the phone (drafts, the background saver, the upload queue,
 * pending discards). Each of those is tagged with the inspector it belongs to, and only that inspector sees it or sends it: a second
 * inspector signing in on the same phone never sees the first one's drafts, and nothing of the first one's is ever sent under the second
 * one's name. Set by AuthContext. Same file in acespect-mobile and acespect-ios.
 */
let current: string | null = null;
const listeners = new Set<(id: string | null) => void>();

export const getCurrentUserId = (): string | null => current;

export function setCurrentUserId(id: string | null): void {
  if (id === current) return;
  current = id;
  listeners.forEach((l) => l(id));
}

export function subscribeCurrentUser(l: (id: string | null) => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/**
 * True when the signed-in inspector may see and send something tagged with `ownerId`: only its own inspector, and nothing tagged while
 * nobody is signed in. Work from before tagging (no tag) is handled as it always was; the first inspector to sign in claims it
 * (services/drafts.ts claimUntaggedDrafts, services/syncManager.ts claimQueueFor), so it does not stay untagged.
 */
export function isMine(ownerId: string | undefined | null): boolean {
  return !ownerId || ownerId === current;
}
