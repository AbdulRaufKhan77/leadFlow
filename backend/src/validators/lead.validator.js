import { z } from 'zod';
import { AI_LABELS, CONTACT_CHANNELS, LEAD_PRIORITIES, LEAD_SOURCES, LEAD_STATUSES, PHONE_REGEX } from '../models/Lead.js';

// "+1 (234) 567-890" -> "+1234567890". Keeps a leading "+", drops spaces, dashes, dots, brackets.
export function normalizePhone(value) {
  return value.trim().replace(/[\s\-().]/g, '');
}

export function normalizeEmail(value) {
  return value.trim().toLowerCase();
}

const email = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email({ message: 'Invalid email address' }));

const phone = z
  .string()
  .transform(normalizePhone)
  .pipe(
    z.string().regex(PHONE_REGEX, {
      message: 'Phone must be in international format, e.g. +971501234567',
    }),
  );

const name = z.string().trim().min(1, 'Name is required').max(200);
const businessType = z.string().trim().min(1).max(100);
const requirements = z.string().trim().max(2000);
const budget = z.number().nonnegative();

const newLeadFields = {
  name,
  email: email.optional(),
  phone: phone.optional(),
  source: z.enum(LEAD_SOURCES),
  businessType: businessType.optional(),
  requirements: requirements.optional(),
  budget: budget.optional(),
  priority: z.enum(LEAD_PRIORITIES).optional(),
};

const hasEmailOrPhone = [
  (data) => data.email || data.phone,
  { message: 'Either email or phone is required', path: ['email'] },
];

// POST /api/leads (dashboard / API key). Unknown fields are rejected (strictObject) so typos
// like "emial" fail loudly. followUpsStopped: true = never send this lead automatic follow-ups,
// e.g. someone who replied to your cold email and is already talking to you.
export const createLeadSchema = z
  .strictObject({ ...newLeadFields, followUpsStopped: z.boolean().optional() })
  .refine(...hasEmailOrPhone);

// POST /api/forms/:formKey/leads (public website forms): visitors can't switch follow-ups off.
export const formLeadSchema = z.strictObject(newLeadFields).refine(...hasEmailOrPhone);

// PATCH /api/leads/:id. Status has its own endpoint, so it is not accepted here.
// Fields can be changed but not cleared, so a lead always keeps an email or a phone.
export const updateLeadSchema = z
  .strictObject({
    name: name.optional(),
    email: email.optional(),
    phone: phone.optional(),
    source: z.enum(LEAD_SOURCES).optional(),
    businessType: businessType.optional(),
    requirements: requirements.optional(),
    budget: budget.optional(),
    priority: z.enum(LEAD_PRIORITIES).optional(),
    assignedTo: z.string().trim().min(1).max(200).optional(),
    lastContactedAt: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .optional(),
    followUpsStopped: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const updateLeadStatusSchema = z.strictObject({
  status: z.enum(LEAD_STATUSES),
});

// POST /api/leads/:id/contact: "I just called / messaged / emailed this lead".
export const contactLeadSchema = z.strictObject({
  channel: z.enum(CONTACT_CHANNELS),
  note: z.string().trim().min(1).max(2000).optional(),
});

// POST /api/leads/:id/notes
export const addNoteSchema = z.strictObject({
  text: z.string().trim().min(1, 'Note is empty').max(2000),
});

export const leadIdParamsSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid lead id'),
});

// Query strings arrive as text, so numbers are coerced.
export const listLeadsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(LEAD_STATUSES).optional(),
  priority: z.enum(LEAD_PRIORITIES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  aiLabel: z.enum(AI_LABELS).optional(),
  search: z.string().trim().min(1).max(100).optional(),
  // newest = newest first (default); score = highest AI score first (unscored leads last).
  sort: z.enum(['newest', 'score']).default('newest'),
});
