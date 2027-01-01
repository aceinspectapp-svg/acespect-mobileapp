import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { newJobSchema } from './postDilapidation.schemas';
import { postDilapidationService } from './postDilapidation.service';

const actorOf = (req: Request) => {
  if (!req.user) throw ApiError.unauthorized();
  return { id: req.user.id, role: req.user.role };
};
/** The new inspection a prior report is brought in for (the fields beside the file, or in the body). */
const jobOf = (req: Request) => newJobSchema.parse(req.body ?? {});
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
  preparing: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ preparing: await postDilapidationService.preparing() });
  }),
  upload: asyncHandler(async (req: Request, res: Response) => {
    const actor = actorOf(req);
    if (!req.file) throw ApiError.badRequest('Choose the prior report (PDF).');
    res.status(202).json({ original: await postDilapidationService.uploadPdf(req.file, actor, jobOf(req)) });
  }),
  replaceFile: asyncHandler(async (req: Request, res: Response) => {
    const actor = actorOf(req);
    if (!req.file) throw ApiError.badRequest('Choose the prior report (PDF).');
    res.status(202).json({ original: await postDilapidationService.replacePdf(idOf(req), req.file, actor) });
  }),
  fromInspection: asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ original: await postDilapidationService.fromInspection(req.body.inspectionId, req.body.report, actorOf(req), jobOf(req)) });
  }),
  fromReport: asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ original: await postDilapidationService.fromReport(req.body.reportId, actorOf(req), jobOf(req)) });
  }),
  get: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    res.json({ original: await postDilapidationService.get(idOf(req)) });
  }),
  update: asyncHandler(async (req: Request, res: Response) => {
    res.json({ original: await postDilapidationService.update(idOf(req), req.body, actorOf(req)) });
  }),
  sitePicture: asyncHandler(async (req: Request, res: Response) => {
    actorOf(req);
    if (!req.file) throw ApiError.badRequest('Choose a picture.');
    res.status(201).json(await postDilapidationService.sitePicture(idOf(req), req.file));
  }),
  remove: asyncHandler(async (req: Request, res: Response) => {
    res.json(await postDilapidationService.remove(idOf(req), actorOf(req)));
  }),
  createJob: asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json({ job: await postDilapidationService.createJob(idOf(req), req.body, actorOf(req)) });
  }),
  changeJob: asyncHandler(async (req: Request, res: Response) => {
    await postDilapidationService.changeJobType(idOf(req), req.body.propertyType, actorOf(req));
    res.json({ changed: true });
  }),
  forInspector: asyncHandler(async (req: Request, res: Response) => {
    const actor = actorOf(req);
    res.json({ original: await postDilapidationService.forInspector(idOf(req), actor.id) });
  }),
};
