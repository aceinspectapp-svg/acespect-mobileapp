import express, { Request, Response } from 'express';
import helmet from 'helmet';
import { readdirSync } from 'fs';
import { join } from 'path';
import compression from 'compression';
import { auditContext } from './lib/auditTrail';
import cors from 'cors';
import morgan from 'morgan';
import { env } from './config/env';
import { prisma } from './lib/prisma';
import { apiLimiter } from './middleware/rateLimit';
import { clientIp } from './middleware/clientIp';
import { errorHandler, notFound } from './middleware/errorHandler';
import { authRouter } from './modules/auth/auth.routes';
import { inspectionsRouter } from './modules/inspections/inspections.routes';
import { finalReportsRouter, reportLockRouter } from './modules/finalReports/finalReports.routes';
import { reviewRouter } from './modules/review/review.routes';
import { templatesRouter } from './modules/templates/templates.routes';
import { webRouter } from './modules/web/web.routes';
import { mediaRouter } from './modules/media/media.routes';
import { adminUsersRouter } from './modules/adminUsers/adminUsers.routes';
import { qcRouter } from './modules/qc/qc.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { postDilapidationRouter } from './modules/postDilapidation/postDilapidation.routes';
import { previousStageRouter } from './modules/previousStage/previousStage.routes';
import { jobNumbersRouter } from './modules/jobNumbers/jobNumbers.routes';
import { reportPageMisconfigured, reportPageOrigin } from './lib/reportPdf';

export function createApp() {
  const app = express();

  // Security + parsing
  app.disable('x-powered-by');
  // Express's own guess at the visitor's address (one proxy hop assumed). Behind Railway that guess is unreliable -- it often lands on one of
  // Railway's own servers, shared by every visitor -- so clientIp (next) replaces it with the real address from X-Real-IP, which Railway's
  // edge sets on every request. This stays as the fallback where that header is not used.
  app.set('trust proxy', 1);
  app.use(clientIp);
  app.use(auditContext);
  app.use(helmet());
  // JSON answers compress to a fraction of their size (images, PDFs and other already-compressed files are skipped automatically).
  app.use(compression());
  app.use(
    cors({
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
      // Readable by the web app: Retry-After (how long to wait after a 429) and Content-Disposition (a download's file name). Without this the
      // browser hides them from the page on a cross-origin call.
      exposedHeaders: ['Retry-After', 'Content-Disposition'],
    }),
  );
  // Logged before body-parsing so a payload-too-large rejection below still
  // shows up here -- express.json() throwing calls next(err), which skips
  // any regular middleware registered after it (morgan included), so a
  // rejected submit would otherwise leave zero trace in these logs.
  if (env.NODE_ENV !== 'test') app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  // A full multi-section inspection submit (every section's answers +
  // damages, no photo bytes -- those are separate uploads) can run well
  // past 1mb for a long/detailed report; that default was tight enough to
  // silently reject real submits.
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Liveness — no DB dependency.
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'acespect-backend', timestamp: new Date().toISOString() });
  });

  // Readiness: the database answers and how quickly (for uptime monitors and the performance targets).
  app.get('/health/ready', async (_req: Request, res: Response) => {
    const t0 = Date.now();
    try {
      await prisma.$queryRaw`SELECT 1`;
      // Schema check: migration folders shipped with this build vs migrations the database has applied. "behind" means a release went
      // out without running `prisma migrate deploy`.
      let schema: 'current' | 'behind' | 'unknown' = 'unknown';
      try {
        const shipped = readdirSync(join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
        const applied = await prisma.$queryRaw<Array<{ migration_name: string }>>`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
        const have = new Set(applied.map((r) => r.migration_name));
        schema = shipped.every((n) => have.has(n)) ? 'current' : 'behind';
      } catch { /* folder or table not readable here: report unknown */ }
      // Is this connection to the database encrypted? (Postgres reports it per connection.)
      const tls = await prisma.$queryRaw<Array<{ ssl: boolean }>>`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`.catch(() => []);
      // Where PDF / Word reports open the report page from; "not-set" in production means reports will fail (WEB_APP_URL missing).
      const reportsFrom = reportPageMisconfigured() ? 'not-set' : reportPageOrigin();
      res.json({ status: 'ok', dbMs: Date.now() - t0, schema, dbTls: tls[0]?.ssl ?? null, reportsFrom, timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'degraded', dbMs: Date.now() - t0 });
    }
  });

  // API v1 — media is exempt from the general rate limiter: a single report
  // page can load dozens of photos, which isn't the kind of traffic the
  // limiter exists to blunt.
  app.use('/api/v1/media', mediaRouter);
  app.use('/api/v1', apiLimiter);
  app.use('/api/v1/auth', authRouter);
  // Final Report Versions (ADMIN / REVIEWER): its own router, so the inspection routes above are untouched.
  app.use('/api/v1/inspections/:id/final-versions', finalReportsRouter);
  app.use('/api/v1/inspections/:id/report-lock', reportLockRouter);
  app.use('/api/v1/inspections', inspectionsRouter);
  app.use('/api/v1/review', reviewRouter);
  app.use('/api/v1/post-dilapidation', postDilapidationRouter);
  app.use('/api/v1/previous-stage', previousStageRouter);
  app.use('/api/v1/templates', templatesRouter);
  app.use('/api/v1/job-numbers', jobNumbersRouter);
  app.use('/api/v1/web', webRouter);
  app.use('/api/v1/admin/users', adminUsersRouter);
  app.use('/api/v1/audit', auditRouter);
  app.use('/api/v1/qc', qcRouter);

  // Fallbacks
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
