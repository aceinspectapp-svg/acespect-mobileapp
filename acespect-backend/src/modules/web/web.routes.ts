import { Router } from 'express';
import { previousStageController } from '../previousStage/previousStage.controller';
import { webController } from './web.controller';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { assignSchema, changeRoleSchema, createUserSchema, deactivateUserSchema, damageUpdateSchema, photoEditSchema, photoInfoSchema, photoOptimizeSchema, photoUrlSchema,
  photoReplaceSchema, photosDeleteSchema, photosRestoreSchema, transferRespondSchema, inspectionUpdateSchema, sectionHeadingSchema, sectionUpdateSchema, userUpdateSchema, houspectAccessSchema, officeInspectionSchema, officeInspectionChangeSchema } from './web.schemas';
import { stripSignedMediaLinks } from '../../middleware/stripMediaSignatures';
import { OFFICE_ROLES, STAFF_ROLES } from '../../lib/roles';

const router = Router();
router.use(stripSignedMediaLinks);
const reviewers = requireRole('REVIEWER', 'ADMIN');
const admins = requireRole('ADMIN');
const office = requireRole(...OFFICE_ROLES);

// Every Houspect account may list its colleagues (the website asks on every page load); inspectors get names and roles only -- see
// usersService.listUsers. QC client people (CLIENT / FIELD_USER) are still refused.
router.get('/users', requireAuth, requireRole('INSPECTOR', ...STAFF_ROLES), webController.listUsers);
router.post('/users', requireAuth, admins, validate(createUserSchema), webController.createUser);
router.patch('/users/:id', requireAuth, admins, validate(userUpdateSchema), webController.updateUser);
router.post('/users/:id/role', requireAuth, admins, validate(changeRoleSchema), webController.changeUserRole);
router.post('/users/:id/deactivate', requireAuth, admins, validate(deactivateUserSchema), webController.deactivateUser);
router.post('/users/:id/reactivate', requireAuth, admins, webController.reactivateUser);
router.post('/users/:id/houspect-access', requireAuth, admins, validate(houspectAccessSchema), webController.setUserHouspectAccess);
router.post('/users/:id/invitation', requireAuth, admins, webController.resendUserInvitation);
router.delete('/users/:id/invitation', requireAuth, admins, webController.cancelUserInvitation);
router.post('/users/:id/password-reset', requireAuth, admins, webController.sendUserPasswordReset);
router.get('/assignments', requireAuth, reviewers, webController.assignmentOverview);
router.post('/inspections/:id/assign', requireAuth, reviewers, validate(assignSchema), webController.assignInspection);
router.post('/inspections/:id/transfer-requests', requireAuth, reviewers, webController.requestTransfer);
router.post('/transfer-requests/:id/respond', requireAuth, reviewers, validate(transferRespondSchema), webController.respondTransfer);
router.delete('/transfer-requests/:id', requireAuth, reviewers, webController.cancelTransfer);
router.get('/inspections', requireAuth, webController.listInspections);
// "New inspection" (officeInspection.service.ts): the office makes one for an inspector, and changes or cancels it until they have opened it.
router.post('/inspections', requireAuth, office, validate(officeInspectionSchema), webController.createOfficeInspection);
router.patch('/inspections/:id/office-job', requireAuth, office, validate(officeInspectionChangeSchema), webController.changeOfficeInspection);
router.delete('/inspections/:id/office-job', requireAuth, office, webController.cancelOfficeInspection);
router.get('/inspections/:id', requireAuth, webController.getInspection);
router.get('/inspections/:id/original-report', requireAuth, webController.originalReport);
router.get('/inspections/:id/previous-stage', requireAuth, previousStageController.forViewer);
router.patch(
  '/inspections/:id',
  requireAuth,
  reviewers,
  validate(inspectionUpdateSchema),
  webController.updateInspection,
);
router.get('/inspections/:id/history', requireAuth, reviewers, webController.history);
// The report's headings for this inspection (item 13): set one, or back to the template's.
router.patch('/inspections/:id/section-headings', requireAuth, reviewers, validate(sectionHeadingSchema), webController.setSectionHeading);
router.get('/inspections/:id/send-targets', requireAuth, reviewers, webController.sendTargets);
router.post('/inspections/:id/send-to', requireAuth, reviewers, webController.sendTo);
router.post('/inspections/:id/return-to-inspector', requireAuth, reviewers, webController.returnToInspector);
// Returned, or sent in from the phone, and its inspector has not sent it for review: an admin does it in their place.
router.post('/inspections/:id/move-to-review', requireAuth, admins, webController.moveToReview);
router.post('/inspections/:id/approve-all', requireAuth, reviewers, webController.approveAll);
router.post('/inspections/:id/egnyte/resolve', requireAuth, reviewers, webController.resolveEgnyte);
router.patch(
  '/sections/:id',
  requireAuth,
  reviewers,
  validate(sectionUpdateSchema),
  webController.updateSection,
);
router.post('/inspections/:id/photos/optimize', requireAuth, reviewers, validate(photoOptimizeSchema), webController.optimizePhotos);
router.post('/inspections/:id/photos/delete', requireAuth, reviewers, validate(photosDeleteSchema), webController.deletePhotos);
router.get('/inspections/:id/photos/deleted', requireAuth, reviewers, webController.deletedPhotos);
router.post('/inspections/:id/photos/restore', requireAuth, reviewers, validate(photosRestoreSchema), webController.restorePhotos);
router.post('/photos/info', requireAuth, reviewers, validate(photoInfoSchema), webController.photoInfo);
router.post('/sections/:id/photos/edit', requireAuth, reviewers, validate(photoEditSchema), webController.editPhoto);
router.post('/sections/:id/photos/revert', requireAuth, reviewers, validate(photoUrlSchema), webController.revertPhoto);
router.post('/sections/:id/photos/replace', requireAuth, reviewers, validate(photoReplaceSchema), webController.replacePhoto);
router.post('/sections/:id/photos/delete', requireAuth, reviewers, validate(photoUrlSchema), webController.deletePhoto);
router.patch(
  '/damages/:id',
  requireAuth,
  reviewers,
  validate(damageUpdateSchema),
  webController.updateDamage,
);
router.get('/submission-logs', requireAuth, admins, webController.listSubmissionLogs);
router.get('/mail-status', requireAuth, admins, webController.mailStatus);
router.post('/mail-test', requireAuth, admins, webController.mailTest);
router.get('/submission-health', requireAuth, admins, webController.submissionHealth);

export const webRouter = router;
