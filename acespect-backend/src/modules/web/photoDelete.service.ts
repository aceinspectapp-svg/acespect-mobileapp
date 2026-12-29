/**
 * The website's photo Delete and the admin's Restore (lib/photoDeletion.ts). Delete: an admin, or the reviewer the inspection is assigned
 * to, while it is not with the inspector and the photo's section is not approved (as the other photo tools). Restore and the list of
 * deleted photos: admins only.
 */
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { deletePhoto, listDeletedPhotos, photoIdOf, photoIdsIn, restorePhoto } from '../../lib/photoDeletion';
import { canEdit, isAdmin, isWithInspector, type Actor } from './assignment.rules';

async function remove(inspectionId: string, input: { url: string; reason?: string }, actor: Actor) {
  const photoId = photoIdOf(input.url);
  if (!photoId) throw ApiError.badRequest('That is not a photo link');
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: { id: true, reviewerId: true, status: true, returnedAt: true, sections: { select: { id: true, name: true, reviewStatus: true, photos: true, answers: true, fields: true, damages: { select: { photos: true } } } } },
  });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  if (!canEdit(actor, inspection)) {
    throw new ApiError(403, inspection.reviewerId ? 'This inspection is assigned to another reviewer, so only they (or an admin) can change it.' : 'Assign this inspection to yourself before editing it.', 'NOT_ASSIGNEE');
  }
  if (isWithInspector(inspection)) throw new ApiError(409, 'This inspection has been returned to the inspector. It can be changed again once they send it back for review.', 'WITH_INSPECTOR');
  const section = inspection.sections.find((s) => photoIdsIn(s).has(photoId));
  if (section?.reviewStatus === 'APPROVED') throw new ApiError(409, 'This section is approved. Reopen it before changing its photos.', 'SECTION_APPROVED');
  return deletePhoto({ inspectionId, photoId, actor, reason: input.reason ?? null, source: 'web' });
}

function adminOnly(actor: Actor) {
  if (!isAdmin(actor)) throw new ApiError(403, 'Only an admin can see and restore deleted photos.', 'ADMIN_ONLY');
}

async function list(inspectionId: string, actor: Actor) {
  adminOnly(actor);
  return { photos: await listDeletedPhotos(inspectionId) };
}

async function restore(inspectionId: string, input: { photoId: string }, actor: Actor) {
  adminOnly(actor);
  return restorePhoto({ inspectionId, photoId: input.photoId, actor });
}

export const photoDeleteService = { remove, list, restore };
