import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import db from '../db/connection';
import { reviewerAuth } from '../middleware/auth';
import { NotFoundError, ValidationError, ConflictError, UnauthorizedError } from '../errors';
import { reviewCreateSchema, submissionListSchema, reviewerLoginSchema } from '../validators';
import { config } from '../config';
import { logger } from '../logger';

const router = Router();

const TERMINAL_STATUSES = ['accepted', 'rejected'];

// POST /api/v1/auth/login
router.post('/auth/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = reviewerLoginSchema.parse(req.body);

    const user = await db('reviewer_users').where({ email }).first();
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return next(new UnauthorizedError('Invalid credentials'));
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn },
    );

    res.json({ token, expires_in_seconds: config.jwt.expiresIn });
  } catch (err) {
    next(err);
  }
});

// all routes below require reviewer auth
router.use(reviewerAuth);

// GET /api/v1/submissions
router.get('/submissions', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const filters = submissionListSchema.parse(req.query);
    const { page, limit } = filters;
    const offset = (page - 1) * limit;

    let query = db('submissions as s')
      .join('candidates as c', 's.candidate_id', 'c.id')
      .join('assessment_briefs as ab', 's.assessment_id', 'ab.id')
      .leftJoin('reviews as r', 's.id', 'r.submission_id');

    // apply filters
    if (filters.role) query = query.where('ab.role', filters.role);
    if (filters.status) query = query.where('s.status', filters.status);
    if (filters.city) query = query.where('c.city', filters.city);
    if (filters.submitted_after) query = query.where('s.submitted_at', '>=', filters.submitted_after);
    if (filters.submitted_before) query = query.where('s.submitted_at', '<=', filters.submitted_before);
    if (filters.score_min !== undefined) query = query.where('r.score', '>=', filters.score_min);
    if (filters.score_max !== undefined) query = query.where('r.score', '<=', filters.score_max);

    // count query (clone before pagination)
    const [{ count }] = await query.clone().count('s.id as count');
    const total = parseInt(count as string, 10);

    // single query with explicit join — no N+1
    const rows = await query
      .select(
        's.id', 's.status', 's.submitted_at', 's.created_at', 's.scan_status',
        'c.name as candidate_name', 'c.email as candidate_email', 'c.city as candidate_city',
        'ab.role as assessment_role', 'ab.title as assessment_title',
        'r.score as review_score', 'r.decision as review_decision',
      )
      .orderBy('s.submitted_at', 'desc')
      .limit(limit)
      .offset(offset);

    res.json({
      data: rows.map((r: any) => ({
        id: r.id,
        status: r.status,
        scan_status: r.scan_status,
        submitted_at: r.submitted_at,
        created_at: r.created_at,
        candidate: {
          name: r.candidate_name,
          email: r.candidate_email,
          city: r.candidate_city,
        },
        assessment: {
          role: r.assessment_role,
          title: r.assessment_title,
        },
        review: r.review_score !== null ? {
          score: r.review_score,
          decision: r.review_decision,
        } : null,
      })),
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/submissions/:id
router.get('/submissions/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // single query with all joins — eager loaded, no N+1
    const row = await db('submissions as s')
      .join('candidates as c', 's.candidate_id', 'c.id')
      .join('assessment_briefs as ab', 's.assessment_id', 'ab.id')
      .leftJoin('reviews as r', 's.id', 'r.submission_id')
      .leftJoin('reviewer_users as ru', 'r.reviewer_id', 'ru.id')
      .where('s.id', req.params.id)
      .select(
        's.*',
        'c.name as candidate_name', 'c.email as candidate_email', 'c.city as candidate_city',
        'ab.role as assessment_role', 'ab.title as assessment_title', 'ab.body as assessment_body',
        'r.id as review_id', 'r.score as review_score', 'r.decision as review_decision',
        'r.private_note as review_note', 'r.created_at as review_created_at',
        'ru.email as reviewer_email',
      )
      .first();

    if (!row) {
      return next(new NotFoundError('Submission not found'));
    }

    res.json({
      id: row.id,
      status: row.status,
      scan_status: row.scan_status,
      work_link: row.work_link,
      file_reference: row.file_reference,
      time_taken_minutes: row.time_taken_minutes,
      notes: row.notes,
      challenges: row.challenges,
      submitted_at: row.submitted_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      candidate: {
        name: row.candidate_name,
        email: row.candidate_email,
        city: row.candidate_city,
      },
      assessment: {
        role: row.assessment_role,
        title: row.assessment_title,
        body: row.assessment_body,
      },
      review: row.review_id ? {
        id: row.review_id,
        score: row.review_score,
        decision: row.review_decision,
        private_note: row.review_note,
        reviewer_email: row.reviewer_email,
        created_at: row.review_created_at,
      } : null,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/submissions/:id/review
router.post('/submissions/:id/review', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = reviewCreateSchema.parse(req.body);
    const submissionId = req.params.id;
    const reviewer = req.reviewer!;

    const submission = await db('submissions').where('id', submissionId).first();
    if (!submission) {
      return next(new NotFoundError('Submission not found'));
    }

    if (submission.status === 'pending') {
      return next(new ValidationError('Cannot review a submission that has not been submitted'));
    }

    // block reviewing something in a terminal state unless explicitly re-reviewing
    if (TERMINAL_STATUSES.includes(submission.status) && !data.re_review) {
      return next(new ConflictError(
        `Submission is in terminal state "${submission.status}". Pass re_review: true to override.`
      ));
    }

    const result = await db.transaction(async (trx) => {
      const newStatus = data.decision === 'approved' ? 'accepted'
        : data.decision === 'rejected' ? 'rejected'
        : 'reviewed';

      const existingReview = await trx('reviews').where('submission_id', submissionId).first();

      let review;
      if (existingReview) {
        [review] = await trx('reviews')
          .where('id', existingReview.id)
          .update({
            score: data.score,
            decision: data.decision,
            private_note: data.private_note || null,
            reviewer_id: reviewer.id,
          })
          .returning('*');
      } else {
        [review] = await trx('reviews').insert({
          submission_id: submissionId,
          reviewer_id: reviewer.id,
          score: data.score,
          decision: data.decision,
          private_note: data.private_note || null,
        }).returning('*');
      }

      await trx('submissions')
        .where('id', submissionId)
        .update({ status: newStatus, updated_at: new Date() });

      await trx('audit_logs').insert({
        actor_type: 'reviewer',
        actor_id: reviewer.id,
        action: existingReview ? 'review_updated' : 'review_created',
        submission_id: submissionId,
        metadata: JSON.stringify({
          previous_status: submission.status,
          new_status: newStatus,
          score: data.score,
          decision: data.decision,
        }),
      });

      return review;
    });

    res.status(201).json({
      id: result.id,
      submission_id: submissionId,
      score: result.score,
      decision: result.decision,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
