import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { postDilapidationService } from './postDilapidation.service';

const actorOf = (req: Request) => {
  if (!req.user) throw ApiError.unauthorized();
  return { id: req.user.id, role: req.user.role };
};
const idOf = (req: Request): string => {
  const id = req.params.id;
  if (!id) throw ApiError.badRequest('Id is required');
  return id;
};

export const postDilapidationController = {
  list: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ originals: await postDilapidationService.list() });
  }),
  upload: asyncHandler(async (req: Request, res: Response) => {
    const actor = actorOf(req);
    if (!req.file) throw ApiError.badRequest('Choose the original report PDF');
    res.status(202).json({ original: await postDilapidationService.uploadPdf(req.file, actor) });
  }),
  fromInspection: asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ original: await postDilapidationService.fromInspection(req.body.inspectionId, actorOf(req)) });
  }),
  get: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ original: await postDilapidationService.get(idOf(req)) });
  }),
  update: asyncHandler(async (req: Request, res: Response) => {
    res.json({ original: await postDilapidationService.update(idOf(req), req.body, actorOf(req)) });
  }),
  remove: asyncHandler(async (req: Request, res: Response) => {
    res.json(await postDilapidationService.remove(idOf(req), actorOf(req)));
  }),
  createJob: asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ job: await postDilapidationService.createJob(idOf(req), req.body, actorOf(req)) });
  }),
  forInspector: asyncHandler(async (req: Request, res: Response) => {
    const actor = actorOf(req);
    res.json({ original: await postDilapidationService.forInspector(idOf(req), actor.id) });
  }),
};
