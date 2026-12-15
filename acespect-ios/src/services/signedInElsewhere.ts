import { listDrafts } from './drafts';
import { unsentPartOf } from './liveSync';
import { heldCopy, markHeld } from './serverCopy';
import { getQueueSnapshot } from './syncManager';
import { recordEvent } from './auditEvents';

/**
 * This phone was signed out because the inspector signed in on another phone (one phone at a time; the server answers 401
 * SIGNED_IN_ELSEWHERE). Whatever this phone had not sent yet stays on it, read-only ("held", services/serverCopy.ts), and is listed by
 * section on the "You signed in on another device" screen. Nothing is deleted. When the inspector signs in here again, each held copy is
 * compared with the server: if nothing was saved on the other device since, it is sent as normal; otherwise it stays as an older copy.
 *
 * Same file in acespect-mobile and acespect-ios.
 */
export interface LeftOnPhone {
  draftId: string;
  /** Job number, address, or the kind of inspection. */
  label: string;
  /** Sections not sent, by name. */
  sections: string[];
  /** Photos not on the server. */
  photos: number;
  /** A finished inspection waiting to be sent (all of it). */
  finished?: boolean;
}

/** Holds the signed-in inspector's unsent work and says what it is. Run before the phone forgets who was signed in. */
export async function holdUnsentWork(): Promise<LeftOnPhone[]> {
  const out: LeftOnPhone[] = [];
  for (const d of await listDrafts().catch(() => [])) {
    const part = await unsentPartOf(d.draftId).catch(() => ({ sections: [], photos: 0 }));
    if (part.sections.length === 0 && part.photos === 0) continue;
    if (!(await heldCopy(d.draftId))) await markHeld(d.draftId, { reason: 'signed-out', unsent: part, rowId: d.assignmentId ?? d.draftId });
    out.push({ draftId: d.draftId, label: d.jobNo || d.address || `${d.inspectionType} (${d.propertyType})`, sections: part.sections.map((s) => s.name), photos: part.photos });
  }
  for (const e of getQueueSnapshot().filter((q) => !q.final)) {
    out.push({
      draftId: e.payload.draftId ?? e.id,
      label: e.payload.jobNo || e.payload.address || `${e.payload.inspectionType} (${e.payload.propertyType})`,
      sections: e.payload.sections.filter((s) => s.key !== 'job-info').map((s) => s.name),
      photos: 0,
      finished: true,
    });
  }
  recordEvent('auth.signed_in_elsewhere', { severity: 'notice', message: `Signed out: the inspector signed in on another device (${out.length} inspection(s) with work not sent kept on this phone)`, metadata: { inspections: out.length } });
  return out;
}
