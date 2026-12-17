/**
 * Previous stage details (Construction Stage): what the inspector answers and what the report prints, worked out the same way on the web
 * and on both phones. This file is copied as it is to acespect-mobile/src/previousStage/logic.ts and acespect-ios/src/previousStage/logic.ts
 * (a test checks the copies are the same): it imports nothing but ./types.
 *
 *  - The linked report is copied into the section's answers (`previousStage` / `clientIssuesList`) when the section is opened, so the
 *    report never depends on a later change by the office; a newer copy from the office replaces it ("Updated by the office") and keeps
 *    the answers of the items that are still there.
 *  - While a copy is there, the section shows its items instead of its own questions (fieldsFor): each defect / note with "Still there?"
 *    Yes / No (required) and a Note; each client point with its status and a note. With no copy, the section is as it always was.
 *  - The report prints each item word for word, then the inspector's note in bold -- or, with no note, the default below.
 */
import {
  CLIENT_SNAPSHOT_KEY,
  CLIENT_STATUSES,
  PREV_SNAPSHOT_KEY,
  clientNoteKey,
  clientReasonKey,
  clientStatusKey,
  clientWhereKey,
  isClientIssuesKey,
  isPreviousDefectsKey,
  prevNoteKey,
  prevStillKey,
  type ClientIssuesSnapshot,
  type ClientStatus,
  type PrevSource,
  type PrevStageSnapshot,
  type PreviousStageForInspector,
} from './types';

// ─────────────────────────────── The printed defaults (one place) ───────────────────────────────

/** The bold update when the inspector wrote no note. */
export const UPDATE_DEFAULTS = { yes: 'No change.', no: 'Checked and okay.' } as const;

/** The bold update of a client point, by its status. */
export const CLIENT_STATUS_WORDS: Record<ClientStatus, (where: string, reason: string) => string> = {
  refer_defect: (where) => (where ? `Refer to Defect No ${where.replace(/^(?:defect\s*)?(?:no\.?\s*)?/i, '').replace(/[.\s]+$/, '')}.` : 'Refer to the identified defects.'),
  not_defect: () => 'Checked and not a defect.',
  rectified: () => 'Rectified and no longer an issue.',
  not_inspected: (_, reason) => (reason ? `Could not inspect due to ${reason.replace(/^\s*(?:could not inspect\s*)?(?:due to\s*)?/i, '').replace(/[.\s]+$/, '')}.` : 'Could not inspect.'),
};

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');
/** "set down is to showers only" -> "Set down is to showers only." */
export function sentence(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const c = t[0]!.toUpperCase() + t.slice(1);
  return /[.!?]["')\]]?$/.test(c) ? c : `${c}.`;
}

/** "Houspect Report V230412 Slab Down, dated 19 October 2026." (the parts the office could not fill are left out). */
export function sourceLine(s: PrevSource): string {
  const head = ['Houspect Report', s.ref, s.stage].filter(Boolean).join(' ');
  return `${head}${s.dateText ? `, dated ${s.dateText}` : ''}.`;
}

/** The bold update printed after a previous defect / note. Empty while it is not answered. */
export function updateText(still: unknown, note: unknown): string {
  const n = sentence(asText(note));
  if (n) return n;
  if (still === 'yes') return UPDATE_DEFAULTS.yes;
  if (still === 'no') return UPDATE_DEFAULTS.no;
  return '';
}

/** The bold update printed after a client point: its status in words, then the note. Empty while it has no status. */
export function clientUpdateText(status: unknown, where: unknown, reason: unknown, note: unknown): string {
  const words = (CLIENT_STATUS_WORDS as Record<string, ((w: string, r: string) => string) | undefined>)[asText(status)];
  return [words ? words(asText(where).trim(), asText(reason).trim()) : '', sentence(asText(note))].filter(Boolean).join(' ');
}

// ─────────────────────────────── The copy kept in the answers ───────────────────────────────

type Answers = Record<string, unknown>;

export function previousSnapshot(answers: Answers | null | undefined): PrevStageSnapshot | undefined {
  const s = answers?.[PREV_SNAPSHOT_KEY] as PrevStageSnapshot | undefined;
  return s && typeof s === 'object' && Array.isArray(s.defects) && Array.isArray(s.notes) ? s : undefined;
}
export function clientSnapshot(answers: Answers | null | undefined): ClientIssuesSnapshot | undefined {
  const s = answers?.[CLIENT_SNAPSHOT_KEY] as ClientIssuesSnapshot | undefined;
  return s && typeof s === 'object' && Array.isArray(s.items) ? s : undefined;
}

function snapshotFrom(report: PreviousStageForInspector): PrevStageSnapshot {
  const item = (i: { id: string; text: string; from: 'report' | 'carried'; priorUpdate?: string }) => ({ id: i.id, text: i.text, from: i.from, ...(i.priorUpdate ? { priorUpdate: i.priorUpdate } : {}) });
  return { reportId: report.id, version: report.version, source: report.source, defects: report.defects.map(item), notes: report.notes.map(item) };
}

/**
 * The section's answers with the linked report copied in (Previous Defects: defects and notes; Client List of Issues: the client's points).
 * `updated` is true when an older copy was replaced by the office's newer one -- the screen then says "Updated by the office". Answers to
 * items no longer in the list are dropped. A report with nothing for this section leaves the answers as they are.
 */
export function withReport(sectionKey: string, answers: Answers, report: PreviousStageForInspector): { answers: Answers; changed: boolean; updated: boolean } {
  if (isPreviousDefectsKey(sectionKey)) {
    const old = previousSnapshot(answers);
    if (!report.defects.length && !report.notes.length) return { answers, changed: false, updated: false };
    if (old && old.reportId === report.id && old.version >= report.version) return { answers, changed: false, updated: false };
    const snap = snapshotFrom(report);
    const keep = new Set([...snap.defects, ...snap.notes].map((i) => i.id));
    const next: Answers = {};
    for (const [k, v] of Object.entries(answers)) {
      const m = k.match(/^prev_(.+)_(still|note)$/);
      if (m && !keep.has(m[1]!)) continue;
      next[k] = v;
    }
    next[PREV_SNAPSHOT_KEY] = snap;
    return { answers: next, changed: true, updated: !!old };
  }
  if (isClientIssuesKey(sectionKey)) {
    const old = clientSnapshot(answers);
    if (!report.clientIssues.length) return { answers, changed: false, updated: false };
    if (old && old.reportId === report.id && old.version >= report.version) return { answers, changed: false, updated: false };
    const snap: ClientIssuesSnapshot = { reportId: report.id, version: report.version, items: report.clientIssues.map((c) => ({ id: c.id, text: c.text })) };
    const keep = new Set(snap.items.map((i) => i.id));
    const next: Answers = {};
    for (const [k, v] of Object.entries(answers)) {
      const m = k.match(/^client_(.+)_(status|where|reason|note)$/);
      if (m && !keep.has(m[1]!)) continue;
      next[k] = v;
    }
    next[CLIENT_SNAPSHOT_KEY] = snap;
    return { answers: next, changed: true, updated: !!old };
  }
  return { answers, changed: false, updated: false };
}

// ─────────────────────────────── What the inspector answers ───────────────────────────────

/** A field of the section's form as both platforms' renderers read it; `reference` is read-only text (and photos) from the report. */
export interface RefField {
  key: string;
  label: string;
  type: 'reference' | 'yesno' | 'textarea' | 'pill-select' | 'text';
  order: number;
  required?: boolean;
  placeholder?: string;
  options?: { value: string; label: string }[];
  gate?: { fieldKey: string; equals: string };
  reference?: {
    /** A heading bar ("Items identified at previous inspection") with the source line under it; or one item. */
    kind: 'heading' | 'item';
    text: string;
    /** "1." for a defect, "•" for a note or a client point with no number. */
    marker?: string;
    /** The source line under a heading; for an item: where it is, or its last update. */
    caption?: string;
    /** Item photos: filled in by the screen from the linked report (never stored in the answers). */
    itemId?: string;
  };
}

/** The questions of Previous Defects / Client List of Issues while a report is copied in; null when there is none (the section's own form). */
export function fieldsFor(sectionKey: string, answers: Answers | null | undefined): RefField[] | null {
  if (isPreviousDefectsKey(sectionKey)) {
    const snap = previousSnapshot(answers);
    if (!snap || (!snap.defects.length && !snap.notes.length)) return null;
    const out: RefField[] = [];
    const add = (f: Omit<RefField, 'order'>) => out.push({ ...f, order: out.length });
    const source = sourceLine(snap.source);
    const block = (title: string, items: PrevStageSnapshot['defects'], numbered: boolean, key: string) => {
      if (!items.length) return;
      add({ key: `ref_${key}`, label: title, type: 'reference', reference: { kind: 'heading', text: title, caption: `${source} Updates in bold.` } });
      items.forEach((it, i) => {
        add({
          key: `ref_${it.id}`, label: it.text, type: 'reference',
          reference: { kind: 'item', text: it.text, marker: numbered ? `${i + 1}.` : '•', itemId: it.id, ...(it.priorUpdate ? { caption: `Last update: ${it.priorUpdate}` } : {}) },
        });
        add({ key: prevStillKey(it.id), label: 'Still there?', type: 'yesno', required: true });
        add({ key: prevNoteKey(it.id), label: 'Note (optional, printed in bold after the item)', type: 'textarea', placeholder: `Leave empty to print "${UPDATE_DEFAULTS.yes}" (Yes) or "${UPDATE_DEFAULTS.no}" (No)` });
      });
    };
    block('Items identified at previous inspection', snap.defects, true, 'items');
    block('Notes from previous inspection', snap.notes, false, 'notes');
    return out;
  }
  if (isClientIssuesKey(sectionKey)) {
    const snap = clientSnapshot(answers);
    if (!snap || !snap.items.length) return null;
    const out: RefField[] = [];
    const add = (f: Omit<RefField, 'order'>) => out.push({ ...f, order: out.length });
    add({ key: 'ref_client', label: 'Client Queries', type: 'reference', reference: { kind: 'heading', text: 'Client Queries', caption: 'Each point as the client raised it. Your status and note print in bold after it.' } });
    snap.items.forEach((it, i) => {
      add({ key: `ref_${it.id}`, label: it.text, type: 'reference', reference: { kind: 'item', text: it.text, marker: `${i + 1}.`, itemId: it.id } });
      add({ key: clientStatusKey(it.id), label: 'Status', type: 'pill-select', required: true, options: CLIENT_STATUSES.map((s) => ({ value: s.value, label: s.label })) });
      add({ key: clientWhereKey(it.id), label: 'Defect No / where it is (optional)', type: 'text', gate: { fieldKey: clientStatusKey(it.id), equals: 'refer_defect' } });
      add({ key: clientReasonKey(it.id), label: 'Could not inspect due to …', type: 'text', required: true, gate: { fieldKey: clientStatusKey(it.id), equals: 'not_inspected' } });
      add({ key: clientNoteKey(it.id), label: 'Note (optional)', type: 'textarea' });
    });
    return out;
  }
  return null;
}

/** Items not answered yet ("Item 2: Still there?"), for the section's completeness. */
export function unanswered(sectionKey: string, answers: Answers | null | undefined): string[] {
  const a = answers ?? {};
  const out: string[] = [];
  if (isPreviousDefectsKey(sectionKey)) {
    const snap = previousSnapshot(a);
    snap?.defects.forEach((d, i) => { if (a[prevStillKey(d.id)] !== 'yes' && a[prevStillKey(d.id)] !== 'no') out.push(`Item ${i + 1}: Still there?`); });
    snap?.notes.forEach((n, i) => { if (a[prevStillKey(n.id)] !== 'yes' && a[prevStillKey(n.id)] !== 'no') out.push(`Note ${i + 1}: Still there?`); });
  } else if (isClientIssuesKey(sectionKey)) {
    clientSnapshot(a)?.items.forEach((c, i) => {
      const status = a[clientStatusKey(c.id)];
      if (!status) out.push(`Client point ${i + 1}: Status`);
      else if (status === 'not_inspected' && !asText(a[clientReasonKey(c.id)]).trim()) out.push(`Client point ${i + 1}: Could not inspect due to …`);
    });
  }
  return out;
}

// ─────────────────────────────── What the report prints ───────────────────────────────

export interface PrintedItem { text: string; update: string }
export interface PrintedPrevious { source: string; defects: PrintedItem[]; notes: PrintedItem[] }

/** Previous Defects as the report prints it (null: the section's old form, printed as before). */
export function printedPrevious(answers: Answers | null | undefined): PrintedPrevious | null {
  const snap = previousSnapshot(answers);
  if (!snap) return null;
  const a = answers ?? {};
  const item = (i: { id: string; text: string }): PrintedItem => ({ text: sentence(i.text), update: updateText(a[prevStillKey(i.id)], a[prevNoteKey(i.id)]) });
  return { source: `${sourceLine(snap.source)} Updates in bold.`, defects: snap.defects.map(item), notes: snap.notes.map(item) };
}

/** Client List of Issues as the report prints it (null: the section's old form, printed as before). */
export function printedClient(answers: Answers | null | undefined): PrintedItem[] | null {
  const snap = clientSnapshot(answers);
  if (!snap) return null;
  const a = answers ?? {};
  return snap.items.map((c) => ({ text: sentence(c.text), update: clientUpdateText(a[clientStatusKey(c.id)], a[clientWhereKey(c.id)], a[clientReasonKey(c.id)], a[clientNoteKey(c.id)]) }));
}

/** While the items are loaded, the section's own questions are hidden, so they are not required either (completeness is `unanswered`). */
export function withoutOwnRequirements<F extends { required?: boolean; requiredGroup?: string }>(sectionKey: string, fields: F[], answers: Answers | null | undefined): F[] {
  if (!fieldsFor(sectionKey, answers)) return fields;
  return fields.map((f) => ({ ...f, required: false, requiredGroup: undefined }));
}
