import { Router, type Request } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { OFFICE_ROLES } from '../../lib/roles';
import { askSchema, checkSchema, decideSchema, type CheckInput } from './jobNumbers.schemas';
import { askForApproval, checkNumber, decide, dismiss, listRequests } from './jobNumbers.service';

/**
 * Whether a job number has been used already, and using one again once an admin approves it. For the office (admins and Client Services), the
 * people who make jobs. Who may approve is decided in the service: an admin, never the one who asked.
 */
const router = Router();
const office = requireRole(...OFFICE_ROLES);
const actorOf = (req: Request) => { if (!req.user) throw ApiError.unauthorized(); return req.user; };
const idOf = (req: Request) => String(req.params.id ?? '');

router.get('/check', requireAuth, office, validate(checkSchema, 'query'), asyncHandler(async (req, res) => { res.json(await checkNumber(req.query as unknown as CheckInput, actorOf(req))); }));
router.get('/requests', requireAuth, office, asyncHandler(async (req, res) => { res.json({ requests: await listRequests(actorOf(req)) }); }));
router.post('/requests', requireAuth, office, validate(askSchema), asyncHandler(async (req, res) => { res.status(201).json({ request: await askForApproval(req.body, actorOf(req)) }); }));
router.post('/requests/:id/decide', requireAuth, office, validate(decideSchema), asyncHandler(async (req, res) => { res.json(await decide(idOf(req), req.body, actorOf(req))); }));
router.delete('/requests/:id', requireAuth, office, asyncHandler(async (req, res) => { await dismiss(idOf(req), actorOf(req)); res.json({ dismissed: true }); }));

export const jobNumbersRouter = router;
