import { Injectable } from '@nestjs/common';

/**
 * Deletes a teacher's files from B2 after their account is deleted: every version of every
 * object, since a plain delete only hides a file (CLAUDE.md, docs/SECURITY.md).
 */
@Injectable()
export class StorageCleanup {
  // TODO(phase 4): uploads arrive with imports. Queue a job that deletes every object version
  // under the teacher's prefix in S3_BUCKET_UPLOADS, retried until it succeeds.
  scheduleUserPurge(_userId: string): Promise<void> {
    return Promise.resolve();
  }
}
