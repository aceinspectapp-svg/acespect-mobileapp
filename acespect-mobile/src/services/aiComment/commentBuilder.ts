/**
 * "Write with AI" for a comment / notes field: the inspector dictates (or types) a note, and a model running on the
 * phone turns it into one report sentence in the pattern Houspect asked for:
 *
 *   [Observation] was observed at [location] in the [area], which is [within / outside / not yet assessed against]
 *   the tolerance of [limit] under [reference]; this is rated [risk level] risk as it may lead to [consequence], and
 *   it is recommended that [action] be carried out [timeframe] by [trade or specialist], subject to clause [x] of the
 *   Inspection Terms and Conditions.
 *
 * The model does NOT write the sentence. A phone-sized model writes good English but does not reliably know Australian
 * Standards, the NCC or the Victorian Guide to Standards and Tolerances, and it will happily invent a clause that looks
 * real. So it only fills the parts (JSON, constrained by SLOT_SCHEMA), and this file -- plain code, no model -- puts
 * the sentence together and enforces the rules that matter:
 *  - a reference, tolerance or clause the inspector did not say (or pick in the form) becomes "VERIFY";
 *  - structural / plumbing / roof issues always name the right trade;
 *  - a referral of "None" drops the "by ..." phrase;
 *  - the consequence always reads "may lead to".
 *
 * Kept free of React Native imports so it can be tested with plain Node.
 */

export const VERIFY = 'VERIFY';

/**
 * Clause of the Inspection Terms and Conditions the comment is "subject to". Unknown until the Terms document is
 * supplied, so it prints VERIFY; set it (or pass one to assembleComment) once Houspect confirms the clause.
 */
export const TERMS_CLAUSE: string | null = null;

export const MAX_WORDS = 100;

export type ToleranceStatus = 'within' | 'outside' | 'not_assessed';
export type RiskLevel = 'low' | 'medium' | 'high';

/** What the model returns -- one value per part of the sentence. Empty string = not known. */
export interface CommentSlots {
  observation: string;
  location: string;
  area: string;
  toleranceStatus: ToleranceStatus;
  toleranceLimit: string;
  reference: string;
  riskLevel: RiskLevel;
  consequence: string;
  action: string;
  timeframe: string;
  /** Trade or specialist to refer to, or "None". */
  referral: string;
}

/** Everything the phone knows about the note being written. */
export interface CommentContext {
  /** The inspector's dictated / typed note -- the field's current text. */
  dictation: string;
  /** Where the note sits, e.g. "Elevations — Rear elevation". */
  area: string;
  /** Label of the comment field itself. */
  fieldLabel: string;
  /** The other answers next to the note in the form (label + readable answer). */
  selections: { label: string; answer: string }[];
}

export interface AssembledComment {
  comment: string;
  /** Things the inspector should check before keeping the comment. */
  warnings: string[];
}

/** JSON schema the model's output is constrained to (llama.cpp turns it into a grammar). */
export const SLOT_SCHEMA = {
  type: 'object',
  properties: {
    observation: { type: 'string' },
    location: { type: 'string' },
    area: { type: 'string' },
    toleranceStatus: { type: 'string', enum: ['within', 'outside', 'not_assessed'] },
    toleranceLimit: { type: 'string' },
    reference: { type: 'string' },
    riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
    consequence: { type: 'string' },
    action: { type: 'string' },
    timeframe: { type: 'string' },
    referral: { type: 'string' },
  },
  required: [
    'observation',
    'location',
    'area',
    'toleranceStatus',
    'toleranceLimit',
    'reference',
    'riskLevel',
    'consequence',
    'action',
    'timeframe',
    'referral',
  ],
  additionalProperties: false,
} as const;

export const SYSTEM_PROMPT = `You help a building inspector in Victoria, Australia write one professional report comment.
You receive the inspector's dictated note and the other answers they selected in the inspection form.
Fill in the parts of the comment and return JSON only, with these keys:
- observation: what was observed, as a noun phrase (e.g. "Stepped cracking approximately 2 mm wide to the brickwork"). Combine the dictation with the form selections to describe it more completely, but never add a fact that neither of them contains.
- location: where on the area (e.g. "the north-east corner"), or "" if not stated.
- area: the room, elevation or part of the building (e.g. "rear elevation").
- toleranceStatus: "within" or "outside" only if the note says so, otherwise "not_assessed".
- toleranceLimit: the tolerance limit, only if the note or form gives it, otherwise "".
- reference: the Australian Standard, NCC clause or Guide to Standards and Tolerances item, only if the note or form names it, otherwise "". Never invent a clause, tolerance or Standard number. Never quote text from a Standard.
- riskLevel: "low", "medium" or "high".
- consequence: what it may lead to, as a noun phrase (e.g. "moisture entry and further cracking"). Unconfirmed, so it is read after "may lead to".
- action: the recommended work, as a noun phrase that reads before "be carried out" (e.g. "repointing of the mortar joints").
- timeframe: when (e.g. "within 3 months", "prior to handover", "as soon as practicable").
- referral: the trade or specialist, with "a" or "an" (e.g. "a licensed plumber"), or "None".
Rules:
- Factual, neutral, plain English. No blame, no costs, no legal opinion.
- Structural issues: referral "a structural engineer". Drainage or plumbing: "a licensed plumber". Roof: "a licensed roof plumber".
- Stay within a visual inspection: do not claim anything was tested or measured unless the note says so.`;

const EXAMPLE_CONTEXT: CommentContext = {
  dictation: 'step crack in the brickwork above the laundry window about 2 mil, mortar joints opening up, goes up to the eaves',
  area: 'Elevations — Rear elevation',
  fieldLabel: 'Notes',
  selections: [
    { label: 'Material', answer: 'Brick veneer' },
    { label: 'Condition', answer: 'Fair' },
  ],
};
const EXAMPLE_SLOTS: CommentSlots = {
  observation: 'Stepped cracking approximately 2 mm wide with opening mortar joints to the brick veneer',
  location: 'above the laundry window, extending to the eaves',
  area: 'rear elevation',
  toleranceStatus: 'not_assessed',
  toleranceLimit: '',
  reference: '',
  riskLevel: 'medium',
  consequence: 'moisture entry and further cracking of the brickwork',
  action: 'monitoring of the cracking and repointing of the mortar joints',
  timeframe: 'within 3 months',
  referral: 'a structural engineer',
};

function contextText(ctx: CommentContext): string {
  const lines = [`AREA: ${ctx.area || 'not stated'}`, `FIELD: ${ctx.fieldLabel}`];
  if (ctx.selections.length) {
    lines.push('FORM SELECTIONS:');
    for (const s of ctx.selections) lines.push(`- ${s.label}: ${s.answer}`);
  }
  lines.push(`DICTATION: ${ctx.dictation.trim()}`);
  return lines.join('\n');
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/** System prompt, one worked example, then this note. */
export function buildMessages(ctx: CommentContext): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: contextText(EXAMPLE_CONTEXT) },
    { role: 'assistant', content: JSON.stringify(EXAMPLE_SLOTS) },
    { role: 'user', content: contextText(ctx) },
  ];
}

/** Reads the model's reply into slots; tolerates code fences or text around the JSON, fills anything missing. */
export function parseSlots(raw: string): CommentSlots {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI did not return a comment. Try again.');
  const obj = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  const str = (k: string) => (typeof obj[k] === 'string' ? (obj[k] as string) : '');
  const status = str('toleranceStatus');
  const risk = str('riskLevel').toLowerCase();
  return {
    observation: str('observation'),
    location: str('location'),
    area: str('area'),
    toleranceStatus: status === 'within' || status === 'outside' ? status : 'not_assessed',
    toleranceLimit: str('toleranceLimit'),
    reference: str('reference'),
    riskLevel: risk === 'low' || risk === 'high' ? risk : 'medium',
    consequence: str('consequence'),
    action: str('action'),
    timeframe: str('timeframe'),
    referral: str('referral'),
  };
}

// ---- grounding: a reference / tolerance must come from what the inspector said or picked ----

const squash = (s: string) => s.toLowerCase().replace(/[\s\-–—_/.,:;()]+/g, '');

/** The specific, checkable bits of a reference or tolerance: Standard numbers, clause numbers, measurements. */
function identifiers(s: string): string[] {
  const ids = [
    ...(s.match(/\b(?:AS\s*\/?\s*NZS|AS|NZS|ISO|HB)\s*\d[\d.:]*/gi) ?? []),
    ...(s.match(/\b(?:clause|cl\.?|section|part|table|figure|item)\s*[A-Z]?\d[\dA-Z.]*/gi) ?? []),
    ...(s.match(/\b[A-Z]\d+(?:\.\d+)+[A-Z]?\b/g) ?? []), // NCC-style clause ids, e.g. H2D2, F1.5
    ...(s.match(/\d+(?:\.\d+)?/g) ?? []),
  ];
  return ids.map((id) => (/^\d+(?:\.\d+)?$/.test(id) ? id : squash(id))).filter(Boolean);
}

/** Text the inspector supplied: the dictation plus the form selections. */
export function sourceText(ctx: CommentContext): string {
  return [ctx.dictation, ...ctx.selections.map((s) => `${s.label} ${s.answer}`)].join(' ');
}

/**
 * True when every Standard / clause / number in `value` also appears in what the inspector supplied. A reference with
 * no checkable identifier at all (just "the NCC") is not grounded either -- it would say nothing the reader can check.
 */
export function isGrounded(value: string, source: string): boolean {
  const ids = identifiers(value);
  if (!ids.length) return false;
  const src = squash(source);
  // A bare number has to be one of the numbers the inspector said, not just a digit somewhere in the note.
  const numbers = new Set(source.match(/\d+(?:\.\d+)?/g) ?? []);
  return ids.every((id) => (/^\d+(\.\d+)?$/.test(id) ? numbers.has(id) : src.includes(id)));
}

// ---- trades ----

const TRADE_RULES: { trade: string; re: RegExp }[] = [
  {
    trade: 'a structural engineer',
    re: /\b(structural|structure|footings?|foundations?|slab|subsidence|settlement|heave|beams?|lintels?|bearers?|joists?|stumps?|load[- ]bearing|retaining wall|trusses|truss|rafters?)\b/i,
  },
  {
    trade: 'a licensed roof plumber',
    re: /\b(roof|roofing|roofline|flashings?|gutters?|guttering|valley|ridge capping|box gutter|eaves gutter|roof tiles?|roof sheeting)\b/i,
  },
  {
    trade: 'a licensed plumber',
    re: /\b(drains?|drainage|plumbing|pipes?|pipework|stormwater|sewer|sewage|downpipes?|leak|leaks|leaking|taps?|waste|pits?|agi)\b/i,
  },
];

function isNone(s: string): boolean {
  return /^\s*(none|n\/?a|no|nil|not required|-)?\s*\.?\s*$/i.test(s);
}

/** The trades this note needs under Houspect's rules, plus whatever the model suggested. */
export function tradesFor(slots: CommentSlots, ctx: CommentContext): string[] {
  // What the defect is (not where it is -- "near the downpipe" is not a plumbing issue).
  const text = [ctx.area, slots.area, slots.observation, slots.consequence, slots.action].join(' ');
  const trades = TRADE_RULES.filter((r) => r.re.test(text)).map((r) => r.trade);
  const suggested = clean(slots.referral);
  if (!isNone(suggested)) {
    const key = squash(suggested.replace(/^(a|an)\s+/i, ''));
    const covered = trades.some((t) => squash(t).includes(key) || key.includes(squash(t.replace(/^(a|an)\s+/i, ''))));
    if (!covered) trades.unshift(withArticle(suggested));
  }
  return trades;
}

// ---- assembling the sentence ----

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim().replace(/[.;,]+$/, '');
}

function lowerFirst(s: string): string {
  // Keep acronyms / proper starts like "NCC" or "AS 3700" as they are.
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}

function upperFirst(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function withArticle(s: string): string {
  return /^(a|an|the)\s/i.test(s) ? s : `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`;
}

function joinTrades(trades: string[]): string {
  if (trades.length <= 1) return trades[0] ?? '';
  return `${trades.slice(0, -1).join(', ')} and ${trades[trades.length - 1]}`;
}

function areaFromContext(area: string): string {
  // "Elevations — Rear elevation" -> "rear elevation": the most specific part reads best in the sentence.
  const parts = area.split(/\s+[—–-]\s+/).map((p) => p.trim()).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

export function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

/** Puts the comment together from the model's parts, applying the rules above. */
export function assembleComment(
  slots: CommentSlots,
  ctx: CommentContext,
  termsClause: string | null = TERMS_CLAUSE,
): AssembledComment {
  const warnings: string[] = [];
  const source = sourceText(ctx);
  const or = (s: string, what: string) => {
    const v = clean(s);
    if (v) return v;
    warnings.push(`No ${what} in the note — replace VERIFY.`);
    return VERIFY;
  };

  const observation = upperFirst(or(slots.observation || ctx.dictation, 'observation'));
  const location = lowerFirst(or(clean(slots.location).replace(/^(at|on|in)\s+/i, ''), 'location'));
  // "observed above the door", not "observed at above the door".
  const atLocation = /^(above|below|beneath|under|underneath|near|beside|adjacent|behind|along|around|between|within|across|throughout|to|from|outside|inside)\b/i.test(location)
    ? location
    : `at ${location}`;
  const area = lowerFirst(or(clean(slots.area || areaFromContext(ctx.area)).replace(/^(in\s+)?the\s+/i, ''), 'area'));

  const status =
    slots.toleranceStatus === 'within' ? 'within' : slots.toleranceStatus === 'outside' ? 'outside' : 'not yet assessed against';

  let limit = clean(slots.toleranceLimit);
  if (!limit || !isGrounded(limit, source)) {
    if (limit) warnings.push(`The AI suggested the tolerance "${limit}", which is not in your note — check it and replace VERIFY.`);
    else warnings.push('No tolerance in the note — replace VERIFY.');
    limit = VERIFY;
  }
  let reference = clean(slots.reference);
  if (!reference || !isGrounded(reference, source)) {
    if (reference) warnings.push(`The AI suggested the reference "${reference}", which is not in your note — check it and replace VERIFY.`);
    else warnings.push('No Standard / NCC reference in the note — replace VERIFY.');
    reference = VERIFY;
  }
  if (/^(guide|national construction code|building code)/i.test(reference)) reference = `the ${reference}`;

  const consequence = lowerFirst(or(slots.consequence.replace(/^(may\s+)?(lead\s+to|result\s+in|cause)\s+/i, ''), 'consequence'));
  const action = lowerFirst(or(slots.action.replace(/^(that\s+)?/i, '').replace(/\s+be carried out$/i, ''), 'recommended action'));
  const timeframe = lowerFirst(or(slots.timeframe, 'timeframe'));
  const trades = tradesFor(slots, ctx);
  const clause = termsClause?.trim() || VERIFY;
  if (!termsClause) warnings.push('Terms and Conditions clause not set yet — replace VERIFY.');

  const comment =
    `${observation} was observed ${atLocation} in the ${area}, which is ${status} the tolerance of ${limit} under ${reference}; ` +
    `this is rated ${slots.riskLevel} risk as it may lead to ${consequence}, and it is recommended that ${action} be carried out ${timeframe}` +
    (trades.length ? ` by ${joinTrades(trades)}` : '') +
    `, subject to clause ${clause} of the Inspection Terms and Conditions.`;

  const words = wordCount(comment);
  if (words > MAX_WORDS) warnings.push(`The comment is ${words} words — shorten it to ${MAX_WORDS} or fewer.`);
  return { comment, warnings };
}

// ---- reading the form answers next to the note ----

export interface FieldLike {
  key: string;
  label: string;
  type: string;
  options?: { value: string; label: string }[];
  fields?: FieldLike[];
  itemFields?: FieldLike[];
}
type Answer = unknown;

const OTHER_PREFIX = 'other:';

function optionLabel(field: FieldLike, v: string): string {
  if (v.startsWith(OTHER_PREFIX)) return v.slice(OTHER_PREFIX.length).trim();
  return field.options?.find((o) => o.value === v)?.label ?? v;
}

/** A readable one-line answer, or "" when there is nothing worth telling the model. */
export function describeAnswer(field: FieldLike, value: Answer, depth = 0): string {
  if (value === undefined || value === null || value === '') return '';
  if (field.type === 'photos' || field.type === 'signature') return '';
  if (typeof value === 'string') return clean(optionLabel(field, value));
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === 'string')) return (value as string[]).map((v) => optionLabel(field, v)).filter(Boolean).join(', ');
    if (depth >= 1) return '';
    const sub = field.itemFields ?? field.fields ?? [];
    return (value as Record<string, Answer>[])
      .map((tree) =>
        sub
          .map((f) => {
            const a = describeAnswer(f, tree?.[f.key], depth + 1);
            return a ? `${f.label}: ${a}` : '';
          })
          .filter(Boolean)
          .join('; '),
      )
      .filter(Boolean)
      .map((s) => `(${s})`)
      .join(' ');
  }
  return '';
}

/** The answers next to the note (not the note itself), capped so the prompt stays small. */
export function describeSelections(
  fields: FieldLike[],
  scope: Record<string, Answer>,
  exceptKey: string,
  maxChars = 1200,
): { label: string; answer: string }[] {
  const out: { label: string; answer: string }[] = [];
  let used = 0;
  for (const f of fields) {
    if (f.key === exceptKey) continue;
    const answer = describeAnswer(f, scope[f.key]);
    if (!answer) continue;
    const label = clean(f.label) || f.key;
    used += label.length + answer.length;
    if (used > maxChars) break;
    out.push({ label, answer });
  }
  return out;
}
