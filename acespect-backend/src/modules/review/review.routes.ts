import { Router } from 'express';
import { reviewController } from './review.controller';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { decisionSchema, createPostDilapidationSchema } from './review.schemas';
import { STAFF_ROLES } from '../../lib/roles';

const router = Router();

// Job status — any authenticated user (the submitting app polls this).
router.get('/jobs/:id', requireAuth, reviewController.getJob);

// Reviewer dashboard — gated to REVIEWER / ADMIN.
const reviewers = requireRole('REVIEWER', 'ADMIN');
router.get('/inspectors', requireAuth, requireRole(...STAFF_ROLES), reviewController.listInspectors);
router.get('/inspections', requireAuth, reviewers, reviewController.listInspections);
router.get('/inspections/:id', requireAuth, reviewers, reviewController.getInspectionDetail);
router.post(
  '/summaries/:id/decision',
  requireAuth,
  reviewers,
  validate(decisionSchema),
  reviewController.decide,
);
// "Push" a submitted inspection to an inspector as a Post-Dilapidation baseline. Admins only, like every way of adding one (postDilapidation).
router.post(
  '/inspections/:id/create-post-dilapidation',
  requireAuth,
  requireRole('ADMIN'),
  validate(createPostDilapidationSchema),
  reviewController.createPostDilapidation,
);

export const reviewRouter = router;
