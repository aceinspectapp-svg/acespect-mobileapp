// Final Report Versions retention, by hand: lists (dry run, the default) or deletes (--apply) the files of versions that stopped being the
// current final more than FINAL_REPORT_RETENTION_DAYS ago (default 30). The database rows are kept (fileExpiredAt), each purged file is
// audited (report.final_version.expired), and the current final is never touched. The same purge runs daily in the backend (qc.jobs.ts).
//
//   npx tsx src/scripts/purge-final-report-versions.ts            # dry run: what would be deleted
//   npx tsx src/scripts/purge-final-report-versions.ts --apply    # delete them
import { prisma } from '../lib/prisma';
import { drainAudit } from '../lib/auditTrail';
import { purgeFinalReportVersions, purgeSummary } from '../modules/finalReports/finalReports.purge';

async function main() {
  const apply = process.argv.includes('--apply');
  const r = await purgeFinalReportVersions({ apply });
  if (r.skipped) {
    console.log('Another purge is running (advisory lock held); nothing done.');
  } else if (!r.files.length && !r.failed.length) {
    console.log(`nothing to purge (no file has been out of date for more than ${r.retentionDays} days)`);
  } else {
    console.log(apply ? 'Purged:' : 'Dry run -- would delete (run again with --apply to delete):');
    for (const f of r.files) {
      console.log(`  ${f.jobNo ?? '(no job number)'}  v${f.versionNumber}  ${f.fileName}  not current since ${new Date(f.stoppedAt).toISOString()}  ${f.blobPath}`);
    }
    for (const f of r.failed) console.log(`  FAILED  v${f.candidate.versionNumber}  ${f.candidate.blobPath}: ${f.error}`);
    console.log(purgeSummary(r));
  }
  await drainAudit(5000);
  await prisma.$disconnect();
  if (r.failed.length) process.exitCode = 1;
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
