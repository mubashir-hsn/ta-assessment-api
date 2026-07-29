import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TYPE submission_status AS ENUM (
      'pending', 'submitted', 'under_review', 'reviewed', 'rejected', 'accepted'
    );
    CREATE TYPE review_decision AS ENUM (
      'pending', 'approved', 'rejected', 'needs_revision'
    );
    CREATE TYPE scan_status AS ENUM (
      'pending', 'clean', 'flagged', 'error'
    );
  `);

  await knex.schema.createTable('candidates', (t) => {
    t.uuid('id').primary().defaultTo(knex.fn.uuid());
    t.string('name', 255).notNullable();
    t.string('email', 255).notNullable().unique();
    t.string('city', 100);
    t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
  });

  await knex.schema.createTable('assessment_briefs', (t) => {
    t.uuid('id').primary().defaultTo(knex.fn.uuid());
    t.string('role', 150).notNullable();
    t.string('title', 500).notNullable();
    t.text('body').notNullable();
    t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
  });

  await knex.schema.createTable('submissions', (t) => {
    t.uuid('id').primary().defaultTo(knex.fn.uuid());
    t.uuid('candidate_id').notNullable().references('id').inTable('candidates').onDelete('CASCADE');
    t.uuid('assessment_id').notNullable().references('id').inTable('assessment_briefs').onDelete('CASCADE');
    t.string('private_token', 64).notNullable().unique();
    t.string('work_link', 2048);
    t.string('file_reference', 1024);
    t.integer('time_taken_minutes');
    t.text('notes');
    t.text('challenges');
    t.specificType('status', 'submission_status').defaultTo('pending').notNullable();
    t.specificType('scan_status', 'scan_status').defaultTo('pending').notNullable();
    t.timestamp('submitted_at');
    t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
    t.timestamp('updated_at').defaultTo(knex.fn.now()).notNullable();

    t.unique(['candidate_id', 'assessment_id']);
  });

  // deliberate indexes — see docs/erd.md for reasoning
  await knex.schema.raw('CREATE INDEX idx_submissions_status ON submissions (status)');
  await knex.schema.raw('CREATE INDEX idx_submissions_submitted_at ON submissions (submitted_at)');
  await knex.schema.raw('CREATE INDEX idx_submissions_status_submitted ON submissions (status, submitted_at)');

  await knex.schema.createTable('reviewer_users', (t) => {
    t.uuid('id').primary().defaultTo(knex.fn.uuid());
    t.string('email', 255).notNullable().unique();
    t.string('password_hash', 255).notNullable();
    t.string('role', 50).defaultTo('reviewer').notNullable();
    t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
  });

  await knex.schema.createTable('reviews', (t) => {
    t.uuid('id').primary().defaultTo(knex.fn.uuid());
    t.uuid('submission_id').notNullable().references('id').inTable('submissions').onDelete('CASCADE');
    t.uuid('reviewer_id').notNullable().references('id').inTable('reviewer_users').onDelete('CASCADE');
    t.integer('score').checkBetween([0, 100]);
    t.specificType('decision', 'review_decision').defaultTo('pending').notNullable();
    t.text('private_note');
    t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
  });

  await knex.schema.raw('CREATE INDEX idx_reviews_submission ON reviews (submission_id)');

  await knex.schema.createTable('audit_logs', (t) => {
    t.uuid('id').primary().defaultTo(knex.fn.uuid());
    t.string('actor_type', 50).notNullable(); // 'candidate' | 'reviewer'
    t.uuid('actor_id').notNullable();
    t.string('action', 100).notNullable();
    t.uuid('submission_id').references('id').inTable('submissions').onDelete('SET NULL');
    t.jsonb('metadata').defaultTo('{}');
    t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
  });

  await knex.schema.raw('CREATE INDEX idx_audit_logs_submission ON audit_logs (submission_id)');
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('audit_logs');
  await knex.schema.dropTableIfExists('reviews');
  await knex.schema.dropTableIfExists('reviewer_users');
  await knex.schema.dropTableIfExists('submissions');
  await knex.schema.dropTableIfExists('assessment_briefs');
  await knex.schema.dropTableIfExists('candidates');
  await knex.raw('DROP TYPE IF EXISTS scan_status');
  await knex.raw('DROP TYPE IF EXISTS review_decision');
  await knex.raw('DROP TYPE IF EXISTS submission_status');
}
