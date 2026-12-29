import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { assertReportUnlocked } from '../../lib/reportLock';
import { PART_PREFIX, headingSections, storedHeadings, withHeading } from '../../lib/sectionHeadings';
import { Actor, canEdit, isWithInspector } from './assignment.rules';
import { serializeInspection } from './web.serializers';
import type { SectionHeadingInput } from './web.schemas';

/**
 * Sets or resets one of the report's headings for this inspection (item 13, lib/sectionHeadings.ts): the inspection's own reviewer or an
 * admin, while it is with the office and its final report is not uploaded. `slot` is a section's key (its own heading) or "PART::<heading>"
 * (one of the template's part headings, which must be in a section's text). `text` null, or the template's own heading: back to the
 * template's. Refused (409 SECTION_APPROVED) while a section it is printed in is approved, as the website shows it. Audited
 * (report.heading.edit / report.heading.reset).
 */
async function setHeading(inspectionId: string, input: SectionHeadingInput, actor: Actor) {
  const row = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: { id: true, jobNo: true, reviewerId: true, status: true, returnedAt: true, sectionHeadings: true, sections: { select: { key: true, name: true, reportText: true, reviewStatus: true } } },
  });
  if (!row) throw ApiError.notFound('Inspection not found');
  if (!canEdit(actor, row)) {
    throw new ApiError(403, row.reviewerId ? 'This inspection is assigned to another reviewer, so only they (or an admin) can change it.' : 'Assign this inspection to yourself before editing it.', 'NOT_ASSIGNEE');
  }
  if (isWithInspector(row)) throw new ApiError(409, 'This inspection has been returned to the inspector. It can be changed again once they send it back for review.', 'WITH_INSPECTOR');
  await assertReportUnlocked(inspectionId);

  const part = input.slot.startsWith(PART_PREFIX) ? input.slot.slice(PART_PREFIX.length) : null;
  const owners = headingSections(input.slot, row.sections);
  if (!owners.length) throw ApiError.notFound(part === null ? 'That section is not in this inspection' : 'That heading is not in this report');
  const section = part === null ? owners[0] : undefined;
  // Locked like the section's text and photos: the website shows an approved section's heading read-only, and the server agrees.
  if (owners.some((s) => s.reviewStatus === 'APPROVED')) {
    throw new ApiError(409, 'This section is approved. Reopen it to edit its heading.', 'SECTION_APPROVED');
  }
  const before = storedHeadings(row.sectionHeadings);
  const next = withHeading(before, input.slot, input.template, input.text);
  if (next) {
    await prisma.inspection.update({ where: { id: inspectionId }, data: { sectionHeadings: Object.keys(next).length ? next : Prisma.DbNull } });
    const reset = !(input.slot in next);
    const label = part ?? section!.name;
    await audit({
      category: 'web',
      action: reset ? 'report.heading.reset' : 'report.heading.edit',
      inspectionId,
      jobNo: row.jobNo,
      target: { type: 'Inspection', id: inspectionId, label: row.jobNo ?? inspectionId },
      before: { heading: before[input.slot] ?? input.template },
      after: { heading: next[input.slot] ?? input.template },
      message: reset ? `Heading "${before[input.slot]}" reset to "${input.template}"` : `Heading "${before[input.slot] ?? input.template}" changed to "${next[input.slot]}"`,
      metadata: { slot: input.slot, template: input.template, ...(section ? { sectionKey: section.key, sectionName: label } : { part: label }) },
    });
  }
  const fresh = await prisma.inspection.findUniqueOrThrow({
    where: { id: inspectionId },
    include: { sections: { orderBy: { order: 'asc' }, include: { damages: { orderBy: { order: 'asc' } } } } },
  });
  return serializeInspection(fresh);
}

export const sectionHeadingsService = { setHeading };
