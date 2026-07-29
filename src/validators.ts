import { z } from 'zod';

// basic SSRF prevention: block internal IPs and non-http schemes
function isInternalUrl(urlStr: string): boolean {
  try {
    const url = new URL(urlStr);
    const hostname = url.hostname;
    if (['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname)) return true;
    if (hostname.startsWith('10.')) return true;
    if (hostname.startsWith('192.168.')) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return true;
    if (hostname.endsWith('.internal') || hostname.endsWith('.local')) return true;
    return false;
  } catch {
    return true;
  }
}

const safeUrl = z.string().url().refine(
  (val) => {
    try {
      const url = new URL(val);
      return ['http:', 'https:'].includes(url.protocol);
    } catch {
      return false;
    }
  },
  { message: 'Only http/https URLs are allowed' },
).refine(
  (val) => !isInternalUrl(val),
  { message: 'Internal/private URLs are not allowed' },
);

export const submissionCreateSchema = z.object({
  work_link: safeUrl,
  file_reference: z.string().max(1024).optional(),
  time_taken_minutes: z.number().int().min(1).max(10000),
  notes: z.string().max(10000).optional(),
  challenges: z.string().max(5000).optional(),
});

export const reviewCreateSchema = z.object({
  score: z.number().int().min(0).max(100),
  decision: z.enum(['approved', 'rejected', 'needs_revision']),
  private_note: z.string().max(10000).optional(),
  re_review: z.boolean().optional(), // explicit flag to override terminal-state check
});

export const submissionListSchema = z.object({
  role: z.string().optional(),
  status: z.enum(['pending', 'submitted', 'under_review', 'reviewed', 'rejected', 'accepted']).optional(),
  score_min: z.coerce.number().int().min(0).max(100).optional(),
  score_max: z.coerce.number().int().min(0).max(100).optional(),
  city: z.string().optional(),
  submitted_after: z.string().datetime({ offset: true }).optional(),
  submitted_before: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const reviewerLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export type SubmissionCreate = z.infer<typeof submissionCreateSchema>;
export type ReviewCreate = z.infer<typeof reviewCreateSchema>;
export type SubmissionListQuery = z.infer<typeof submissionListSchema>;
