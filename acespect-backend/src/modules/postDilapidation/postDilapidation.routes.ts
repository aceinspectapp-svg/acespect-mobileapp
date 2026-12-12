import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { postDilapidationController as c } from './postDilapidation.controller';
import { baselineUpdateSchema, createJobSchema, fromInspectionSchema } from './postDilapidation.schemas';

/** Office side of Post-Dilapidation: the original reports and the jobs made from them (reviewers and admins). */
const router = Router();
const office = requireRole('REVIEWER', 'ADMIN');
// Original reports are long (80+ pages, hundreds of photos).
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 120 * 1024 * 1024, files: 1 } });

router.get('/originals', requireAuth, office, c.list);
router.post('/originals', requireAuth, office, upload.single('file'), c.upload);
router.post('/originals/from-inspection', requireAuth, office, validate(fromInspectionSchema), c.fromInspection);
router.get('/originals/:id', requireAuth, office, c.get);
router.patch('/originals/:id', requireAuth, office, validate(baselineUpdateSchema), c.update);
router.delete('/originals/:id', requireAuth, office, c.remove);
router.post('/originals/:id/jobs', requireAuth, office, validate(createJobSchema), c.createJob);

export const postDilapidationRouter = router;
