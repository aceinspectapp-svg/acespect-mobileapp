import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { previousStageController as c } from './previousStage.controller';
import { createSchema, splitSchema, updateSchema } from './previousStage.schemas';

/** Office side of Previous stage details (reviewers and admins): upload, check, mark checked. */
const router = Router();
const office = requireRole('REVIEWER', 'ADMIN');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 120 * 1024 * 1024, files: 1 } });

router.get('/reports', requireAuth, office, c.list);
router.post('/reports', requireAuth, office, upload.single('file'), validate(createSchema), c.create);
router.post('/split-client-issues', requireAuth, office, validate(splitSchema), c.split);
router.get('/reports/:id', requireAuth, office, c.get);
router.patch('/reports/:id', requireAuth, office, validate(updateSchema), c.update);
router.post('/reports/:id/unlink', requireAuth, office, c.unlink);
router.delete('/reports/:id', requireAuth, office, c.remove);

export const previousStageRouter = router;
