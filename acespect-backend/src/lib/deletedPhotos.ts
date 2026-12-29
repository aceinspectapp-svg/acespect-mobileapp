import type { Prisma } from '@prisma/client';
import { photoIdsIn, removeMediaIds } from '../modules/web/photoEdit';

type Db = Pick<Prisma.TransactionClient, 'photo'>;

/** The inspection's turn: its saves and its photo deletions happen one after another, until each transaction ends. */
export async function lockInspection(tx: Prisma.TransactionClient, inspectionId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId} FOR UPDATE`;
}

/** Which of these photos are deleted (modules/web/deletedPhotos.service.ts). */
export async function deletedAmong(db: Db, ids: Iterable<string>): Promise<string[]> {
  const all = [...ids];
  const out: string[] = [];
  for (let i = 0; i < all.length; i += 1000) {
    const rows = await db.photo.findMany({ where: { id: { in: all.slice(i, i + 1000) }, deletionId: { not: null } }, select: { id: true } });
    out.push(...rows.map((r) => r.id));
  }
  return out;
}

/** What someone is saving, without deleted photos: the phone, or a page opened earlier, still has them and would bring them back. */
export async function withoutDeletedPhotos<T>(db: Db, value: T): Promise<T> {
  return removeMediaIds(value, await deletedAmong(db, photoIdsIn(value)));
}
