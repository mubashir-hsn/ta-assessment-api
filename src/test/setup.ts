import { beforeAll, afterAll, beforeEach } from 'vitest';
import db from '../db/connection';
import bcrypt from 'bcrypt';
import crypto from 'crypto';

// test database setup — runs migrations and seeds a minimal dataset
beforeAll(async () => {
  await db.migrate.latest();
  await cleanDb();
  await seedTestData();
});

afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await cleanDb();
  await seedTestData();
});

async function cleanDb() {
  await db('audit_logs').del();
  await db('reviews').del();
  await db('submissions').del();
  await db('reviewer_users').del();
  await db('assessment_briefs').del();
  await db('candidates').del();
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

// stable test tokens
export const TEST_CANDIDATE_TOKEN = 'test-candidate-token-abc123def456';
export const TEST_CANDIDATE_TOKEN_SUBMITTED = 'test-submitted-token-xyz789';
export const TEST_CANDIDATE_TOKEN_ACCEPTED = 'test-accepted-token-final999';

export let testCandidateId: string;
export let testAssessmentId: string;
export let testSubmissionId: string;
export let testSubmittedSubmissionId: string;
export let testAcceptedSubmissionId: string;
export let testReviewerId: string;

async function seedTestData() {
  const [candidate] = await db('candidates').insert({
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    city: 'London',
  }).returning('*');
  testCandidateId = candidate.id;

  const [candidate2] = await db('candidates').insert({
    name: 'Grace Hopper',
    email: 'grace@example.com',
    city: 'New York',
  }).returning('*');

  const [brief] = await db('assessment_briefs').insert({
    role: 'Backend Engineer',
    title: 'Build Assessment API',
    body: 'Build a REST API...',
  }).returning('*');
  testAssessmentId = brief.id;

  const [brief2] = await db('assessment_briefs').insert({
    role: 'Frontend Engineer',
    title: 'Build Dashboard',
    body: 'Build a dashboard...',
  }).returning('*');

  // pending submission (can be submitted to)
  const [sub] = await db('submissions').insert({
    candidate_id: candidate.id,
    assessment_id: brief.id,
    private_token: hashToken(TEST_CANDIDATE_TOKEN),
    status: 'pending',
  }).returning('*');
  testSubmissionId = sub.id;

  // already-submitted submission
  const [sub2] = await db('submissions').insert({
    candidate_id: candidate2.id,
    assessment_id: brief.id,
    private_token: hashToken(TEST_CANDIDATE_TOKEN_SUBMITTED),
    status: 'submitted',
    work_link: 'https://github.com/grace/project',
    time_taken_minutes: 480,
    submitted_at: new Date(),
  }).returning('*');
  testSubmittedSubmissionId = sub2.id;

  // accepted submission (terminal state)
  const [sub3] = await db('submissions').insert({
    candidate_id: candidate.id,
    assessment_id: brief2.id,
    private_token: hashToken(TEST_CANDIDATE_TOKEN_ACCEPTED),
    status: 'accepted',
    work_link: 'https://github.com/ada/project',
    time_taken_minutes: 360,
    submitted_at: new Date('2024-03-01'),
  }).returning('*');
  testAcceptedSubmissionId = sub3.id;

  const passwordHash = await bcrypt.hash('testpass123', 10);
  const [reviewer] = await db('reviewer_users').insert({
    email: 'reviewer@company.com',
    password_hash: passwordHash,
    role: 'reviewer',
  }).returning('*');
  testReviewerId = reviewer.id;
}
