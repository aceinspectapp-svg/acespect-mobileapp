import { Prisma } from '@prisma/client';
import { SubmitInspectionInput } from './inspections.schemas';

const SEC_STATUS: Record<string, 'COMPLETE' | 'PARTIAL' | 'PENDING'> = {
  complete: 'COMPLETE',
  partial: 'PARTIAL',
  pending: 'PENDING',
};

/** Shared shape for writing a section (+ its damages) from the mobile payload. */
export function sectionCreateData(s: SubmitInspectionInput['sections'][number]) {
  return {
    key: s.key,
    name: s.name,
    icon: s.icon,
    order: s.order,
    status: SEC_STATUS[s.status] ?? 'PENDING',
    reportText: s.reportText,
    fields: s.fields as Prisma.InputJsonValue,
    // Raw answers are what makes the section editable again later.
    ...(s.answers ? { answers: s.answers as Prisma.InputJsonValue } : {}),
    photos: s.photos as unknown as Prisma.InputJsonValue,
    pendingPhotos: s.pendingPhotos ?? 0,
    damages: {
      create: s.damages.map((d) => ({
        type: d.type,
        location: d.location,
        direction: d.direction,
        widthMm: d.widthMm,
        lengthMm: d.lengthMm,
        notes: d.notes,
        photos: d.photos as unknown as Prisma.InputJsonValue,
        order: d.order,
      })),
    },
  };
}
