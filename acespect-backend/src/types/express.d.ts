import 'express';
import type { QcContext } from '../modules/qc/qc.context';

/** Augments Express's Request with the authenticated principal and the resolved QC tenant context. */
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        role: string;
        /** The phone sign-in this request's token belongs to (users.mobileSessionId), when it has one. */
        sid?: string;
        /** Where the token was issued: 'web' or 'mobile'; absent on tokens from before this was recorded. */
        client?: 'web' | 'mobile';
      };
      qc?: QcContext;
    }
  }
}

export {};
