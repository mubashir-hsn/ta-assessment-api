import { describe, it, expect } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { config } from '../config';
import db from '../db/connection';
import {
  TEST_CANDIDATE_TOKEN,
  TEST_CANDIDATE_TOKEN_SUBMITTED,
  TEST_CANDIDATE_TOKEN_ACCEPTED,
  testSubmittedSubmissionId,
  testAcceptedSubmissionId,
  testReviewerId,
} from './setup';

function makeReviewerToken(overrides: Record<string, any> = {}) {
  return jwt.sign(
    { id: testReviewerId, email: 'reviewer@company.com', role: 'reviewer', ...overrides },
    config.jwt.secret,
    { expiresIn: '1h' },
  );
}

describe('Candidate endpoints', () => {
  it('rejects request with missing/invalid candidate token with 404', async () => {
    const res = await request(app).get('/api/v1/brief/totally-bogus-token-that-does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.message).toContain('not found');
  });

  it('fetches assessment brief with valid token', async () => {
    const res = await request(app).get(`/api/v1/brief/${TEST_CANDIDATE_TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.candidate.name).toBe('Ada Lovelace');
    expect(res.body.assessment.role).toBe('Backend Engineer');
    expect(res.body.submission_status).toBe('pending');
  });

  it('rejects submission with malformed work_link with field-level 400', async () => {
    const res = await request(app)
      .post(`/api/v1/submissions/${TEST_CANDIDATE_TOKEN}`)
      .send({
        work_link: 'file:///etc/passwd',
        time_taken_minutes: 300,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields).toBeDefined();
    expect(res.body.error.fields['work_link']).toBeDefined();
  });

  it('rejects internal IP in work_link (SSRF prevention)', async () => {
    const res = await request(app)
      .post(`/api/v1/submissions/${TEST_CANDIDATE_TOKEN}`)
      .send({
        work_link: 'http://192.168.1.1/admin',
        time_taken_minutes: 300,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.fields['work_link']).toContain('Internal');
  });

  it('accepts valid submission and returns 201', async () => {
    const res = await request(app)
      .post(`/api/v1/submissions/${TEST_CANDIDATE_TOKEN}`)
      .send({
        work_link: 'https://github.com/ada/assessment',
        time_taken_minutes: 480,
        notes: 'Focused on API design and testing.',
        challenges: 'Time management with the async job design.',
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('submitted');
    expect(res.body.submitted_at).toBeDefined();
  });

  it('rejects duplicate submission for same candidate+assessment with 409', async () => {
    // token for already-submitted submission
    const res = await request(app)
      .post(`/api/v1/submissions/${TEST_CANDIDATE_TOKEN_SUBMITTED}`)
      .send({
        work_link: 'https://github.com/grace/second-attempt',
        time_taken_minutes: 600,
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });
});

describe('Reviewer auth', () => {
  it('rejects reviewer action without auth token with 401', async () => {
    const res = await request(app).get('/api/v1/submissions');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects reviewer action with expired token with 401', async () => {
    const expiredToken = jwt.sign(
      { id: testReviewerId, email: 'reviewer@company.com', role: 'reviewer' },
      config.jwt.secret,
      { expiresIn: '0s' },
    );

    const res = await request(app)
      .get('/api/v1/submissions')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error.message).toContain('expired');
  });

  it('rejects non-reviewer role with 403', async () => {
    const candidateToken = jwt.sign(
      { id: 'some-id', email: 'candidate@example.com', role: 'candidate' },
      config.jwt.secret,
      { expiresIn: '1h' },
    );

    const res = await request(app)
      .get('/api/v1/submissions')
      .set('Authorization', `Bearer ${candidateToken}`);

    expect(res.status).toBe(403);
  });

  it('logs in reviewer and returns JWT', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'reviewer@company.com', password: 'testpass123' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    expect(res.body.expires_in_seconds).toBeDefined();
  });
});

describe('Reviewer submission list', () => {
  it('lists submissions with pagination', async () => {
    const token = makeReviewerToken();
    const res = await request(app)
      .get('/api/v1/submissions?page=1&limit=10')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toBeDefined();
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.pagination).toBeDefined();
    expect(res.body.pagination.page).toBe(1);
    expect(res.body.pagination.limit).toBe(10);
  });

  it('filters submissions by status', async () => {
    const token = makeReviewerToken();
    const res = await request(app)
      .get('/api/v1/submissions?status=submitted')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    for (const item of res.body.data) {
      expect(item.status).toBe('submitted');
    }
  });

  it('returns submission detail with eager-loaded relations', async () => {
    const token = makeReviewerToken();
    const res = await request(app)
      .get(`/api/v1/submissions/${testSubmittedSubmissionId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.candidate).toBeDefined();
    expect(res.body.candidate.name).toBe('Grace Hopper');
    expect(res.body.assessment).toBeDefined();
    expect(res.body.assessment.role).toBe('Backend Engineer');
  });
});

describe('Review creation and audit logging', () => {
  it('creates a review and audit log entry in the same transaction', async () => {
    const token = makeReviewerToken();

    const res = await request(app)
      .post(`/api/v1/submissions/${testSubmittedSubmissionId}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        score: 85,
        decision: 'approved',
        private_note: 'Strong API design, good error handling.',
      });

    expect(res.status).toBe(201);
    expect(res.body.score).toBe(85);
    expect(res.body.decision).toBe('approved');

    // verify audit log was created
    const auditLogs = await db('audit_logs')
      .where({ submission_id: testSubmittedSubmissionId, action: 'review_created' });

    expect(auditLogs.length).toBe(1);
    expect(auditLogs[0].actor_type).toBe('reviewer');
    expect(auditLogs[0].actor_id).toBe(testReviewerId);

    const meta = auditLogs[0].metadata;
    expect(meta.score).toBe(85);
    expect(meta.decision).toBe('approved');
    expect(meta.previous_status).toBe('submitted');
    expect(meta.new_status).toBe('accepted');
  });

  it('rejects review on terminal-state submission without re_review flag', async () => {
    const token = makeReviewerToken();
    const res = await request(app)
      .post(`/api/v1/submissions/${testAcceptedSubmissionId}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({ score: 90, decision: 'approved' });

    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('terminal state');
  });

  it('allows re-review on terminal-state with re_review flag', async () => {
    const token = makeReviewerToken();
    const res = await request(app)
      .post(`/api/v1/submissions/${testAcceptedSubmissionId}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({ score: 70, decision: 'needs_revision', re_review: true });

    expect(res.status).toBe(201);
    expect(res.body.decision).toBe('needs_revision');
  });
});
