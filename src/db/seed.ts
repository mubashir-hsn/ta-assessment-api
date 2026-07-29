import { faker } from '@faker-js/faker';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import db from './connection';

faker.seed(42); // reproducible seed data

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

const ROLES = ['Backend Engineer', 'Frontend Engineer', 'Product Designer', 'Data Analyst'];

const BRIEFS: Array<{ role: string; title: string; body: string }> = [
  {
    role: 'Backend Engineer',
    title: 'Build a Technical Assessment API',
    body: `## Assessment Brief\n\nDesign and implement a REST API for managing technical assessments.\n\nYour solution should demonstrate:\n- Clean API design with proper authentication\n- Database modeling with migrations\n- Input validation and error handling\n- Testing strategy\n\nTime expectation: 8-12 hours.\n\nSubmit a link to your repository and note any tradeoffs you made.`,
  },
  {
    role: 'Frontend Engineer',
    title: 'Assessment Dashboard UI',
    body: `## Assessment Brief\n\nBuild a dashboard for HR reviewers to manage candidate submissions.\n\nRequirements:\n- Filterable list view (by status, role, date)\n- Submission detail view with scoring interface\n- Responsive design\n- Accessible markup\n\nTime expectation: 6-10 hours.\n\nDeploy to Vercel/Netlify and share the link.`,
  },
  {
    role: 'Product Designer',
    title: 'Redesign the Candidate Experience',
    body: `## Assessment Brief\n\nRedesign the candidate-facing assessment flow.\n\nDeliverables:\n- User journey map of current vs proposed flow\n- Hi-fi mockups for 3 key screens (Figma)\n- Brief write-up explaining design decisions\n\nTime expectation: 4-6 hours.`,
  },
  {
    role: 'Data Analyst',
    title: 'Hiring Pipeline Analysis',
    body: `## Assessment Brief\n\nAnalyze the provided hiring pipeline dataset.\n\nDeliverables:\n- Identify bottlenecks in the funnel by role and city\n- Recommend data-driven improvements\n- Present findings in a notebook or slide deck\n\nTime expectation: 4-6 hours.`,
  },
];

const CITIES = [
  'London', 'Manchester', 'Berlin', 'Amsterdam', 'Dublin',
  'Paris', 'Stockholm', 'Barcelona', 'Lisbon', 'Toronto',
  'New York', 'San Francisco', 'Austin', 'Remote',
];

const STATUSES = ['pending', 'submitted', 'under_review', 'reviewed', 'rejected', 'accepted'] as const;

async function seed() {
  console.log('Seeding database...');

  // clean existing data (order matters due to FK constraints)
  await db('audit_logs').del();
  await db('reviews').del();
  await db('submissions').del();
  await db('reviewer_users').del();
  await db('assessment_briefs').del();
  await db('candidates').del();

  // insert briefs
  const briefIds: string[] = [];
  for (const brief of BRIEFS) {
    const [row] = await db('assessment_briefs').insert({
      role: brief.role,
      title: brief.title,
      body: brief.body,
    }).returning('id');
    briefIds.push(row.id);
  }
  console.log(`  ${briefIds.length} assessment briefs created`);

  // insert reviewers
  const reviewerPassword = await bcrypt.hash('reviewer123', 10);
  const reviewerIds: string[] = [];
  const reviewerEmails = ['sarah.chen@company.com', 'james.murphy@company.com', 'priya.patel@company.com'];
  for (const email of reviewerEmails) {
    const [row] = await db('reviewer_users').insert({
      email,
      password_hash: reviewerPassword,
      role: 'reviewer',
    }).returning('id');
    reviewerIds.push(row.id);
  }
  console.log(`  ${reviewerIds.length} reviewers created (password: reviewer123)`);

  // insert ~150 candidates
  const candidateIds: string[] = [];
  const candidateCount = 150;
  for (let i = 0; i < candidateCount; i++) {
    const firstName = faker.person.firstName();
    const lastName = faker.person.lastName();
    const [row] = await db('candidates').insert({
      name: `${firstName} ${lastName}`,
      email: faker.internet.email({ firstName, lastName, provider: 'example.com' }).toLowerCase(),
      city: faker.helpers.arrayElement(CITIES),
    }).returning('id');
    candidateIds.push(row.id);
  }
  console.log(`  ${candidateIds.length} candidates created`);

  // create submissions — roughly 60% of candidates have submissions
  const rawTokens: Array<{ candidateId: string; token: string }> = [];
  let submissionCount = 0;

  for (let i = 0; i < candidateIds.length; i++) {
    const candidateId = candidateIds[i];

    // each candidate gets assigned 1-2 assessments randomly
    const briefCount = faker.helpers.weightedArrayElement([
      { value: 1, weight: 7 },
      { value: 2, weight: 3 },
    ]);

    const assignedBriefs = faker.helpers.arrayElements(briefIds, briefCount);

    for (const assessmentId of assignedBriefs) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const hashedToken = hashToken(rawToken);

      const status = faker.helpers.weightedArrayElement([
        { value: 'pending' as const, weight: 20 },
        { value: 'submitted' as const, weight: 30 },
        { value: 'under_review' as const, weight: 15 },
        { value: 'reviewed' as const, weight: 15 },
        { value: 'accepted' as const, weight: 10 },
        { value: 'rejected' as const, weight: 10 },
      ]);

      const isSubmitted = status !== 'pending';
      const submittedAt = isSubmitted
        ? faker.date.between({ from: '2024-01-01', to: '2024-06-30' })
        : null;

      const [submission] = await db('submissions').insert({
        candidate_id: candidateId,
        assessment_id: assessmentId,
        private_token: hashedToken,
        work_link: isSubmitted ? faker.internet.url() : null,
        file_reference: isSubmitted && faker.datatype.boolean(0.4)
          ? `uploads/${candidateId}/${faker.string.uuid()}.zip`
          : null,
        time_taken_minutes: isSubmitted ? faker.number.int({ min: 120, max: 720 }) : null,
        notes: isSubmitted ? faker.lorem.paragraph() : null,
        challenges: isSubmitted && faker.datatype.boolean(0.6)
          ? faker.lorem.sentence()
          : null,
        status,
        scan_status: isSubmitted ? faker.helpers.arrayElement(['clean', 'pending']) : 'pending',
        submitted_at: submittedAt,
      }).returning('*');

      submissionCount++;
      rawTokens.push({ candidateId, token: rawToken });

      // create reviews for reviewed/accepted/rejected submissions
      if (['reviewed', 'accepted', 'rejected'].includes(status)) {
        const reviewerId = faker.helpers.arrayElement(reviewerIds);
        await db('reviews').insert({
          submission_id: submission.id,
          reviewer_id: reviewerId,
          score: faker.number.int({ min: 20, max: 95 }),
          decision: status === 'accepted' ? 'approved' : status === 'rejected' ? 'rejected' : 'pending',
          private_note: faker.lorem.sentences(2),
        });

        await db('audit_logs').insert({
          actor_type: 'reviewer',
          actor_id: reviewerId,
          action: 'review_created',
          submission_id: submission.id,
          metadata: JSON.stringify({ score: true, decision: true }),
        });
      }

      // audit log for submission creation
      await db('audit_logs').insert({
        actor_type: 'candidate',
        actor_id: candidateId,
        action: isSubmitted ? 'submission_created' : 'submission_initialized',
        submission_id: submission.id,
        metadata: JSON.stringify({ status }),
      });
    }
  }

  console.log(`  ${submissionCount} submissions created`);

  // write a few sample tokens to stdout so you can test with them
  console.log('\n  Sample tokens for testing (first 5):');
  for (const { candidateId, token } of rawTokens.slice(0, 5)) {
    const candidate = await db('candidates').where({ id: candidateId }).first();
    console.log(`    ${candidate.name}: ${token}`);
  }

  console.log('\nSeed complete.');
  await db.destroy();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
