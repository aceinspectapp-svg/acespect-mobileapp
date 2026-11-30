// Lists the inspector accounts that use QC only (no Houspect access), for an administrator to check after the Houspect access
// migration (prisma/migrations/20261127090000_houspect_access). The migration gives QC only to an inspector whose only QC role is
// Private Inspector and who has never done a Houspect inspection; a real Houspect inspector in that position is switched back on
// from Admin -> Users ("Houspect access").
//
//   npx tsx src/scripts/list-houspect-access.ts
import { prisma } from '../lib/prisma';

async function main() {
  const rows = await prisma.user.findMany({
    where: { role: 'INSPECTOR', houspectAccess: false },
    orderBy: { email: 'asc' },
    select: {
      email: true, name: true, isActive: true, createdById: true,
      qcMemberships: { select: { role: true, status: true, client: { select: { name: true } } } },
    },
  });
  if (!rows.length) {
    console.log('No inspector uses QC only.');
    return;
  }
  console.log(`${rows.length} inspector account(s) use QC only:\n`);
  for (const r of rows) {
    const clients = r.qcMemberships.map((m) => `${m.client.name} (${m.role}${m.status === 'ACTIVE' ? '' : `, ${m.status.toLowerCase()}`})`).join('; ') || 'no QC client';
    const note = r.createdById ? '  <- added through Admin -> Users: probably Houspect staff' : '';
    console.log(`- ${r.name ?? '(no name)'} <${r.email}>${r.isActive ? '' : ' [switched off]'}: ${clients}${note}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
