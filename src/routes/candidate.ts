import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import db from '../db/connection';
import { NotFoundError, ConflictError, ValidationError } from '../errors';
import { submissionCreateSchema } from '../validators';
import { enqueueSubmissionJobs } from '../jobs/producer';
import { logger } from '../logger';

const router = Router();

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

// GET /api/v1/brief/:token
// 404 for invalid token — don't leak whether the format is "close"
router.get('/brief/:token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const hashed = hashToken(req.params.token);

    const submission = await db('submissions')
      .where('private_token', hashed)
      .first();

    if (!submission) {
      return next(new NotFoundError('Assessment not found'));
    }

    const brief = await db('assessment_briefs')
      .where('id', submission.assessment_id)
      .first();

    const candidate = await db('candidates')
      .where('id', submission.candidate_id)
      .first();

    res.json({
      candidate: { name: candidate.name, email: candidate.email },
      assessment: {
        id: brief.id,
        role: brief.role,
        title: brief.title,
        body: brief.body,
      },
      submission_status: submission.status,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/submissions/:token
router.post('/submissions/:token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const hashed = hashToken(req.params.token);

    const submission = await db('submissions')
      .where('private_token', hashed)
      .first();

    if (!submission) {
      return next(new NotFoundError('Assessment not found'));
    }

    // checking uniqueness in-app too so we can return a clean 409 instead of a raw pg constraint error
    if (submission.status !== 'pending') {
      return next(new ConflictError('Submission already exists for this assessment'));
    }

    const data = submissionCreateSchema.parse(req.body);

    const now = new Date();
    const updated = await db.transaction(async (trx) => {
      const [row] = await trx('submissions')
        .where('id', submission.id)
        .update({
          work_link: data.work_link,
          file_reference: data.file_reference || null,
          time_taken_minutes: data.time_taken_minutes,
          notes: data.notes || null,
          challenges: data.challenges || null,
          status: 'submitted',
          submitted_at: now,
          updated_at: now,
        })
        .returning('*');

      await trx('audit_logs').insert({
        actor_type: 'candidate',
        actor_id: submission.candidate_id,
        action: 'submission_created',
        submission_id: submission.id,
        metadata: JSON.stringify({
          work_link: data.work_link,
          has_file: !!data.file_reference,
          time_taken_minutes: data.time_taken_minutes,
        }),
      });

      return row;
    });

    // fire background jobs after transaction commits
    try {
      await enqueueSubmissionJobs(updated.id);
    } catch (jobErr) {
      logger.warn({ err: jobErr, submissionId: updated.id }, 'Failed to enqueue background jobs — will need manual retry');
    }

    res.status(201).json({
      id: updated.id,
      status: updated.status,
      submitted_at: updated.submitted_at,
    });
  } catch (err) {
    next(err);
  }
});

// stub presigned upload endpoint
router.post('/uploads/presign', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const key = `uploads/${crypto.randomUUID()}/${req.body.filename || 'file'}`;
    // in a real system this would call S3's createPresignedPost
    res.json({
      upload_url: `https://s3.example.com/assessments/${key}?X-Amz-Signature=stub`,
      file_reference: key,
      expires_in: 3600,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
