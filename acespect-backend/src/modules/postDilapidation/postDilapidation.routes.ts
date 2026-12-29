import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { ApiError } from '../../utils/ApiError';
import { postDilapidationController as c } from './postDilapidation.controller';
import { baselineUpdateSchema, createJobSchema, fromInspectionSchema, fromReportSchema } from './postDilapidation.schemas';

/**
 * Preparing a post-dilapidation: its prior report and sending it to an inspector. ADMINS ONLY (the client's decision, 29 Dec 2026). The
 * inspector reads the prior report through GET /inspections/:id/baseline-report, a reviewer through GET /web/inspections/:id/original-report.
 */
const router = Router();
const office = requireRole('ADMIN');
// Original reports are long (80+ pages, hundreds of photos).
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 120 * 1024 * 1024, files: 1, fields: 5 } });
const receivePdf = (req: Request, res: Response, next: NextFunction) =>
  upload.single('file')(req, res, (err?: unknown) => {
    const code = (err as { code?: string } | undefined)?.code;
    if (code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'That file is larger than 120 MB. A prior report can be at most 120 MB.', 'FILE_TOO_LARGE'));
    if (code === 'LIMIT_UNEXPECTED_FILE' || code === 'LIMIT_FILE_COUNT') return next(ApiError.badRequest('Upload one PDF, in the field "file".'));
    return next(err);
  });

router.get('/preparing', requireAuth, office, c.preparing);
router.get('/originals', requireAuth, office, c.list);
router.post('/originals', requireAuth, office, receivePdf, c.upload);
router.post('/originals/from-inspection', requireAuth, office, validate(fromInspectionSchema), c.fromInspection);
router.post('/originals/from-report', requireAuth, office, validate(fromReportSchema), c.fromReport);
router.get('/originals/:id', requireAuth, office, c.get);
router.patch('/originals/:id', requireAuth, office, validate(baselineUpdateSchema), c.update);
router.delete('/originals/:id', requireAuth, office, c.remove);
router.post('/originals/:id/file', requireAuth, office, receivePdf, c.replaceFile);
router.post('/originals/:id/jobs', requireAuth, office, validate(createJobSchema), c.createJob);

export const postDilapidationRouter = router;
