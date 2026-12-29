import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { webService } from '../web/web.service';
import { previousStageService as s } from './previousStage.service';
import type { PreviousStageUpdate } from './previousStage.service';

const actorOf = (req: Request) => {
  if (!req.user) throw ApiError.unauthorized();
  return { id: req.user.id, role: req.user.role };
};
const idOf = (req: Request): string => {
  const id = req.params.id;
  if (!id) throw ApiError.badRequest('Id is required');
  return id;
};

export const previousStageController = {
  // Office
  list: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ reports: await s.list() });
  }),
  create: asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as { target?: string; clientText?: string; inspectionId?: string };
    res.status(202).json({ report: await s.create({ target: String(body.target ?? ''), clientText: body.clientText, inspectionId: body.inspectionId }, req.file, actorOf(req)) });
  }),
  get: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ report: await s.get(idOf(req)) });
  }),
  update: asyncHandler(async (req: Request, res: Response) => {
    res.json({ report: await s.update(idOf(req), req.body as PreviousStageUpdate, actorOf(req)) });
  }),
  split: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ clientIssues: s.split(String((req.body as { text?: string }).text ?? '')) });
  }),
  remove: asyncHandler(async (req: Request, res: Response) => {
    res.json(await s.remove(idOf(req), actorOf(req)));
  }),
  unlink: asyncHandler(async (req: Request, res: Response) => {
    res.json({ report: await s.unlink(idOf(req), actorOf(req)) });
  }),
  // Inspector (phone)
  lookup: asyncHandler(async (req: Request, res: Response) => {
    res.json(await s.lookup(idOf(req), String(req.query.stage ?? ''), actorOf(req)));
  }),
  respond: asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as { reportId: string; accept: boolean };
    res.json(await s.respond(idOf(req), body.reportId, body.accept, actorOf(req)));
  }),
  // Web editor / review page: anyone who may open the inspection.
  forViewer: asyncHandler(async (req: Request, res: Response) => {
    const user = req.user;
    if (!user) throw ApiError.unauthorized();
    const id = idOf(req);
    await webService.assertCanViewInspection(id, user);
    res.json({ report: await s.forViewer(id) });
  }),
};
