import { randomUUID } from 'crypto';
import type { ClientIssue } from './types';

/**
 * The client's issues, split from what the office pasted (an email or a typed list) into points:
 *  - numbered lines ("1.", "1)", "(1)", "Item 1:", "a)") and bulleted lines ("-", "*", "•") each start a point, and the lines under one
 *    (not numbered) carry it on;
 *  - with no numbers or bullets, each paragraph (a blank line between) is a point; a pasted email with no blank lines is one point per line;
 *  - greetings, sign-offs and email headers ("Hi Peter,", "Kind regards", "From: …") are left out.
 * The office can edit, join, split, add or remove points afterwards.
 */
const MARKER = /^\s*(?:\(?\d{1,3}[.)]|\(?[a-z][.)](?=\s)|item\s+\d{1,3}\s*[:.-]|[-*•●▪◦‣–])\s*/i;
const NOISE = /^(?:hi|hello|dear|good (?:morning|afternoon|evening))\b[^.]{0,40}[,!]?$|^(?:kind |best |warm )?regards\b|^thanks?(?: you)?(?: so much)?[,.!]*$|^cheers[,.!]*$|^(?:from|to|sent|cc|bcc|subject|date)\s*:|^sent from my |^-{2,}\s*original message/i;

/** A sign-off ("Thanks,", "Thanks, J", "Kind regards Jo Citizen", "Cheers!"): the email's points end there. Not "Thanks for checking the leak." */
const SIGN_OFF = /^(?:many |kind |best |warm )?(?:regards|thanks|thank you|cheers)(?: (?:so much|again|heaps))?[,.!]*(?:\s+[^\s.]+){0,3}$/i;

export function splitClientIssues(text: string): ClientIssue[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // Stop at a quoted earlier email or a signature block.
  const end = lines.findIndex((l) => /^\s*(?:on .+ wrote:|-{2,}\s*original message|_{5,})\s*$/i.test(l) || /^(?:kind |best |warm )?regards\b/i.test(l.trim()) || SIGN_OFF.test(l.trim()));
  const body = (end >= 0 ? lines.slice(0, end) : lines).map((l) => l.replace(/\s+$/, ''));
  const marked = body.some((l) => MARKER.test(l));
  const points: string[] = [];
  if (marked) {
    let cur: string | null = null;
    for (const l of body) {
      const t = l.trim();
      if (!t) continue;
      if (MARKER.test(l)) {
        if (cur) points.push(cur);
        cur = t.replace(MARKER, '').trim();
      } else if (cur !== null) {
        cur = `${cur} ${t}`;
      } else if (!NOISE.test(t)) {
        // Lines before the first numbered one: an introduction, kept as a point only when it reads like one ("The garage door …").
        if (t.length > 25 && !/[:]$/.test(t)) points.push(t);
      }
    }
    if (cur) points.push(cur);
  } else {
    const paragraphs = body.join('\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const source = paragraphs.length > 1 ? paragraphs : body.map((l) => l.trim()).filter(Boolean);
    for (const p of source) {
      const t = p.replace(/\s*\n\s*/g, ' ').trim();
      if (t && !NOISE.test(t)) points.push(t);
    }
  }
  return points
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p && !NOISE.test(p) && /[a-z]/i.test(p) && !/:$/.test(p))
    .map((p) => ({ id: randomUUID(), text: p }));
}
