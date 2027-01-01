import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { ApiError } from '../../utils/ApiError';
import { OFFICE_ROLES } from '../../lib/roles';
import { postDilapidationController as c } from './postDilapidation.controller';
import { baselineUpdateSchema, changeJobSchema, createJobSchema, fromInspectionSchema, fromReportSchema } from './postDilapidation.schemas';

/**
 * Preparing a post-dilapidation: its prior report and sending it to an inspector. For the office only: admins and Client Services, the two
 * roles that make inspections. The inspector reads the prior report through GET /inspections/:id/baseline-report, a reviewer through
 * GET /web/inspections/:id/original-report.
 */
const router = Router();
const office = requireRole(...OFFICE_ROLES);
// Original reports are long (80+ pages, hundreds of photos).
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 120 * 1024 * 1024, files: 1, fields: 5 } });
const uploadPicture = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1, fields: 5 } });
const receive = (one: multer.Multer, tooLarge: string, what: string) => (req: Request, res: Response, next: NextFunction) =>
  one.single('file')(req, res, (err?: unknown) => {
    const code = (err as { code?: string } | undefined)?.code;
    if (code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, tooLarge, 'FILE_TOO_LARGE'));
    if (code === 'LIMIT_UNEXPECTED_FILE' || code === 'LIMIT_FILE_COUNT') return next(ApiError.badRequest(`Upload one ${what}, in the field "file".`));
    return next(err);
  });
const receivePdf = receive(upload, 'That file is larger than 120 MB. A prior report can be at most 120 MB.', 'PDF');
const receivePicture = receive(uploadPicture, 'That picture is larger than 40 MB.', 'picture');

router.get('/preparing', requireAuth, office, c.preparing);
router.get('/originals', requireAuth, office, c.list);
router.post('/originals', requireAuth, office, receivePdf, c.upload);
router.post('/originals/from-inspection', requireAuth, office, validate(fromInspectionSchema), c.fromInspection);
router.post('/originals/from-report', requireAuth, office, validate(fromReportSchema), c.fromReport);
router.get('/originals/:id', requireAuth, office, c.get);
router.patch('/originals/:id', requireAuth, office, validate(baselineUpdateSchema), c.update);
router.delete('/originals/:id', requireAuth, office, c.remove);
router.post('/originals/:id/file', requireAuth, office, receivePdf, c.replaceFile);
router.post('/originals/:id/site-picture', requireAuth, office, receivePicture, c.sitePicture);
router.post('/originals/:id/jobs', requireAuth, office, validate(createJobSchema), c.createJob);
router.patch('/jobs/:id', requireAuth, office, validate(changeJobSchema), c.changeJob);

export const postDilapidationRouter = router;
