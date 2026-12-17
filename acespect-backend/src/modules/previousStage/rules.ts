/**
 * The wording rules the previous-stage reader goes by, in one place:
 *  - is a carried item still open, judging by its bold update ("No change." vs "Checked and okay.");
 *  - is a note standard wording every report of that kind carries (left out) or something the inspector saw on this site (kept);
 *  - the office template's own instructions left in a report by mistake ("[Reviewer to check photos …]"), which are removed.
 */

// ─────────────────────────────── Still open? ───────────────────────────────

/** Updates that keep an item open. Checked first: "Appears to be okay. To be reassessed …" is still open. */
const OPEN = /\b(no change|not (?:yet )?(?:done|rectified|attended(?: to)?|completed?|fixed|installed|addressed|resolved)|to be (?:reassessed|re-?checked|checked|monitored|confirmed|completed|attended)|reassess|still|outstanding|remains?|refer (?:to )?(?:the )?report|builder to (?:check|confirm|rectify|attend|provide|advise)|could not (?:be )?(?:inspected|inspect|checked|check|accessed|access|viewed|seen)|not inspected|unable to|subject to checking|in progress|incomplete|partially|pending|ongoing|yet to be)\b/i;
/** Updates that close an item. */
const CLOSED = /\b(checked and (?:okay|ok|satisfactory|acceptable)|appears? to be (?:okay|ok|satisfactory|acceptable|rectified|fixed|done|completed?)|done and satisfactory|rectified|completed?|no longer (?:an issue|applicable|relevant)|resolved|fixed|attended to|satisfactory|okay|acceptable|n\/a)\b/i;

/**
 * Is a carried item still open, from its bold update? Open words win ("Appears to be okay. To be reassessed …" stays open); an update
 * with neither (or no update at all) is kept as open, so the office decides on the check screen rather than an item silently vanishing.
 */
export function isStillOpen(update: string | undefined): boolean {
  const u = (update ?? '').trim();
  if (!u) return true;
  if (OPEN.test(u)) return true;
  return !CLOSED.test(u);
}

// ─────────────────────────────── Standard notes ───────────────────────────────

/**
 * Sentences every report of a stage carries whatever the site: the office templates' standing notes (Nov 2026) and the app's own
 * (acespect-web/src/web/construction/stages.ts standingNotes; keep the two in step). Site concerns the templates offer for the reviewer to
 * keep "if relevant" (ground falls, site cut, security fence, rubbish, windows, sisalation …) are NOT here: when they are in a report they
 * describe this site, and the office follows them up at the next stage.
 */
export const STANDARD_NOTES: string[] = [
  'This inspection is focussed on the key structural items of the framing, bracing and fixing. Minor variations in framing will be subject to additional straightening at pre-plaster stage with packing and trimming to studs and plates.',
  'Houspect inspectors are registered builders and architects, not engineers, and the pre-pour inspection is not a verification of the design or computations of the footings/slab based on the soil tests. The requirements for foundations are specified by the engineers.',
  'Our inspection is limited to checking the positioning and pegging of the boxing of the slab, in relation to the site plan and the floor plan',
  'The inspector contacted the slab/site supervisor regarding defects/concerns, and they are to be attended to prior to the concrete pour.',
  'Builder to provide the owner with copies of all certificates of compliance from trades for electrical, plumbing, waterproofing and insulation installation.',
  'Builder to provide to the owner all information for appliances including handbooks, warranties and certificates.',
  'Builder to provide the owner with the Certificate of Occupancy (COO) from the building surveyor.',
  'Whilst this inspection included a visual check of accessible waterproofing membranes, there are limitations',
  'Houspect notes there are some constraints in establishing consistency between various industry methods of measurement',
  'Generally, industry methods of measurements are to the outer perimeter of external walls.',
  'As the apartment is completed and all linings',
  'Unless shown otherwise, dimensions shown on drawings for internal walls always refer to the structure',
  'This would increase the floor',
  'Membranes can be damaged by trades',
  'Under the Building/Construction Guideline to Standards and Tolerances 2.05 the frame/structure is the point for basing measurements',
  '2.05 Measuring internal building dimensions.',
  'The owner could make an allowance for the extra floor area that would be counted if the plaster linings were excluded.',
  'Regular maintenance or repair work to the common areas of the apartment complex',
  'Regular maintenance or repair work to the common areas of the unit complex',
  "Houspect's inspection is focussed on the specific Apartment in scope",
  "Houspect's inspection is focussed on the specific Unit in scope",
  'Roof coverings in an apartment complex are common property and need to be maintained through the Owners Corporation.',
];
/** "The workmanship of the framework is generally to a satisfactory industry standard, except for the defects noted above." (any stage). */
const WORKMANSHIP = /\bthe (?:finish and )?workmanship\b[^.]*?\bis (?:not )?generally to a satisfactory industry standard\b[^.]*\.?/gi;

export const normal = (s: string): string =>
  s.replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Is a note only standard wording? Every standard sentence is taken out (a long one by its first words, up to its own length); a note with
 * fewer than 15 letters of its own left is standard. A standard lead with the inspector's own words after it is kept whole.
 */
export function isStandardNote(note: string): boolean {
  let rest = normal(note).replace(/^"+|"+$/g, '');
  rest = rest.replace(WORKMANSHIP, ' ');
  for (const s of STANDARD_NOTES) {
    const n = normal(s);
    for (let at = rest.indexOf(n.slice(0, Math.min(60, n.length))); at >= 0; at = rest.indexOf(n.slice(0, Math.min(60, n.length)))) {
      // A standard note is matched by its start, and runs to the end of the sentence it starts (at least its own length).
      const full = endOfSentences(rest, at, n.length);
      rest = `${rest.slice(0, at)} ${rest.slice(at + full)}`;
    }
  }
  return rest.replace(/[^a-z]/g, '').length < 15;
}

/** From `at`, at least `min` characters on, to the end of that sentence (the next ". " or the end). */
function endOfSentences(s: string, at: number, min: number): number {
  const stop = s.indexOf('. ', at + Math.max(0, min - 1));
  return (stop < 0 ? s.length : stop + 1) - at;
}

// ─────────────────────────────── Template instructions ───────────────────────────────

/** The office template's own instructions and Word field codes, left in a report by mistake: removed from every paragraph. */
const INSTRUCTION = /\[[^\]]*\b(?:reviewer|admin|staff|click here|delete|remove|insert|enter|alter|check|leave in|if not)\b[^\]]*\]?|\((?:admin|reviewer|staff)\b[^)]*\)|\bMACROBUTTON\s+\S+|\bFILLIN\s+"[^"]*"(?:\s*\\[a-z*]\s*(?:"[^"]*"|\S+))*|\\\*\s*MERGEFORMAT/gi;

export function withoutInstructions(s: string): string {
  return s.replace(INSTRUCTION, ' ').replace(/[ \t]+/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
}

// ─────────────────────────────── Bits of wording ───────────────────────────────

const PHOTO_REFS = /Photo(?:graph)?s?\s+((?:\d{1,5}(?:\s*(?:to|-|–)\s*\d{1,5})?(?:\s*,\s*|\s+and\s+|\s*&\s*)?)+)/gi;
export function photoRefsIn(text: string): string[] {
  return [...text.matchAll(PHOTO_REFS)].map((m) => m[1]!.replace(/[\s,.&]+$/, '').replace(/\s*(and|&)\s*$/i, '').trim()).filter(Boolean);
}

/** "Monday, 16 November 2026" / "16th November 2026" -> "16 November 2026". */
export function dateOnly(text: string | undefined): string | undefined {
  const m = text?.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\s+(\d{4})/);
  return m ? `${Number(m[1])} ${m[2]![0]!.toUpperCase()}${m[2]!.slice(1).toLowerCase()} ${m[3]}` : undefined;
}

/** The stage a report says it is ("Frame", "Frame Stage", "Slab Down & Frame Stage", "PCI-Handover"): tidied for the source line. */
export function stageName(text: string | undefined): string | undefined {
  const t = (text ?? '').replace(/\s+/g, ' ').replace(/\bstage\b\.?$/i, '').trim();
  return t || undefined;
}
