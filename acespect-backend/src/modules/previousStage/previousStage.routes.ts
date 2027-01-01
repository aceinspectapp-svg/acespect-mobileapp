import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { OFFICE_ROLES } from '../../lib/roles';
import { previousStageController as c } from './previousStage.controller';
import { createSchema, splitSchema, updateSchema } from './previousStage.schemas';

/**
 * Office side of Previous stage details: upload, check, edit, mark checked, unlink, delete, client issues. For admins and Client Services --
 * reviewers, inspectors and everyone else get 403. (Reviewers see the inspector's answers on the review page, which reads the section's answers and
 * GET /web/inspections/:id/previous-stage, not these routes.)
 */
const router = Router();
const office = requireRole(...OFFICE_ROLES);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 120 * 1024 * 1024, files: 1 } });

router.get('/reports', requireAuth, office, c.list);
router.post('/reports', requireAuth, office, upload.single('file'), validate(createSchema), c.create);
router.post('/split-client-issues', requireAuth, office, validate(splitSchema), c.split);
router.get('/reports/:id', requireAuth, office, c.get);
router.patch('/reports/:id', requireAuth, office, validate(updateSchema), c.update);
router.post('/reports/:id/unlink', requireAuth, office, c.unlink);
router.delete('/reports/:id', requireAuth, office, c.remove);

export const previousStageRouter = router;
