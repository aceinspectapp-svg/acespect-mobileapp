import { Router } from 'express';
import { rebindAuditContext } from '../../lib/auditTrail';
import multer from 'multer';
import { inspectionsService } from './inspections.service';
import { postDilapidationController } from '../postDilapidation/postDilapidation.controller';
import { previousStageController } from '../previousStage/previousStage.controller';
import { respondSchema } from '../previousStage/previousStage.schemas';
import { inspectionsController } from './inspections.controller';
import { validate } from '../../middleware/validate';
import { requireAuth, requireHouspect } from '../../middleware/auth';
import { requireReportUnlocked } from '../../lib/reportLock';
import { requireReportReviewed } from '../../lib/reportReviewGuard';
import { stripSignedMediaLinks } from '../../middleware/stripMediaSignatures';
import { makeOriginalPhotosZip, makeSectionPhotosZip } from './photosZip';
import { webService } from '../web/web.service';
import { fetchOriginalPhoto, fetchPhotoStream } from '../../lib/storage';
import { latestPrintedPhotoNumbers } from '../../lib/reportPhotoNumbers';
import { deletedAmong } from '../../lib/photoDeletion';
import { audit } from '../../lib/auditTrail';
import { logSecurityEvent } from '../../lib/securityLog';
import { submitInspectionSchema, syncSectionSchema, updateInspectionSchema } from './inspections.schemas';

export const sectionPhotosZip = makeSectionPhotosZip({
  assertCanViewSection: webService.assertCanViewSection,
  getSectionPhotos: inspectionsService.getSectionPhotos,
  fetchPhotoStream,
  audit: audit as never,
  logSecurityEvent,
  requireAuth,
});

export const originalPhotosZip = makeOriginalPhotosZip({
  assertCanViewInspection: webService.assertCanViewInspection,
  getInspectionPhotos: inspectionsService.getInspectionPhotos,
  fetchOriginalPhoto,
  getReportPhotoNumbers: latestPrintedPhotoNumbers,
  deletedAmong,
  audit: audit as never,
  logSecurityEvent,
  requireAuth,
});

const router = Router();
router.use(stripSignedMediaLinks);

// In-memory upload (buffer forwarded to Egnyte); 40 MB cap per photo (a 50-megapixel phone photo can pass 20 MB).
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });

// The phone's Houspect inspection routes: a QC-only person (lib/apps.ts) is refused.
router.post('/submit', requireAuth, requireHouspect, validate(submitInspectionSchema), inspectionsController.submit);
router.post('/client-error', requireAuth, inspectionsController.clientError);
router.put('/:id/sync', requireAuth, requireHouspect, validate(syncSectionSchema), inspectionsController.syncSection);
router.post('/:id/discard', requireAuth, requireHouspect, inspectionsController.discard);
router.post('/photos', requireAuth, requireHouspect, upload.single('photo'), rebindAuditContext, inspectionsController.uploadPhoto);
// Post-Dilapidation jobs admin has pushed to the calling inspector, not yet
// picked up -- must come before the /:id routes below.
router.get('/assigned', requireAuth, requireHouspect, inspectionsController.listAssigned);
router.get('/in-progress', requireAuth, requireHouspect, inspectionsController.listInProgress);
router.post('/states', requireAuth, requireHouspect, inspectionsController.draftStates);
router.get('/returned', requireAuth, requireHouspect, inspectionsController.listReturned);
router.get('/:id/returned-edit', requireAuth, requireHouspect, inspectionsController.getReturnedForEdit);
router.get('/:id/continue', requireAuth, requireHouspect, inspectionsController.getForContinue);
// Draft editing + hand-off to review, both restricted to the owning inspector.
router.patch('/:id', requireAuth, requireHouspect, validate(updateInspectionSchema), inspectionsController.update);
router.post('/:id/finalize', requireAuth, requireHouspect, inspectionsController.finalize);
router.get('/:id/baseline-sections', requireAuth, requireHouspect, inspectionsController.getBaselineSections);
// Post-Dilapidation from an original report: the checked original (sections, paragraphs, photos) for the job's own inspector.
router.get('/:id/baseline-report', requireAuth, requireHouspect, postDilapidationController.forInspector);
// Construction Stage, Previous stage details: the report linked to this inspection, or one to offer ("is this your job?"), and the answer.
router.get('/:id/previous-stage', requireAuth, requireHouspect, previousStageController.lookup);
router.post('/:id/previous-stage/respond', requireAuth, requireHouspect, validate(respondSchema), previousStageController.respond);
router.get('/:id/report.pdf', requireAuth, requireReportUnlocked, requireReportReviewed, inspectionsController.downloadReportPdf);
router.get('/:id/report.docx', requireAuth, requireReportUnlocked, requireReportReviewed, inspectionsController.downloadReportDocx);
// The same files made in the background, for large reports (lib/reportJobs.ts): start, ask how it is going, download.
// Every route that makes or hands out the generated report answers 423 once a final version is uploaded (lib/reportLock.ts), and 409
// REPORT_NOT_REVIEWED while any section other than Job Information is not approved yet (lib/reportReviewGuard.ts).
router.post('/:id/report-jobs', requireAuth, requireReportUnlocked, requireReportReviewed, inspectionsController.createReportJob);
// Both files made ahead when the report page opens, so the download that follows is immediate (inspections.controller.ts).
router.post('/:id/report-jobs/prepare', requireAuth, requireReportUnlocked, requireReportReviewed, inspectionsController.prepareReportJobs);
router.get('/:id/report-jobs/:jobId', requireAuth, inspectionsController.getReportJob);
router.get('/:id/report-jobs/:jobId/file', requireAuth, requireReportUnlocked, requireReportReviewed, inspectionsController.downloadReportJob);
// "Download all photos": signed-in and allowed to see the inspection, or a short-lived signed link from /photos-link. Never public.
router.get('/sections/:sectionId/photos-link', requireAuth, sectionPhotosZip.link);
router.get('/sections/:sectionId/photos.zip', sectionPhotosZip.access, sectionPhotosZip.download);
// "Download all original photos" (the link printed under the report's description): the link is made for a signed-in user who may open
// the inspection; the zip opens with that long-lived signed link, or for a signed-in user who may open it. Never public.
router.get('/:id/original-photos-link', requireAuth, originalPhotosZip.link);
router.get('/:id/original-photos.zip', originalPhotosZip.access, originalPhotosZip.download);
router.get('/:id', requireAuth, inspectionsController.getById);

export const inspectionsRouter = router;
