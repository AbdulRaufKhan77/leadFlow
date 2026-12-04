import { Router } from 'express';
import { z } from 'zod';
import * as controller from '../controllers/lead.controller.js';
import { validate } from '../middleware/validation.middleware.js';
import { leadRateLimit } from '../middleware/rateLimit.middleware.js';
import { createLeadSchema } from '../validators/lead.validator.js';

// Public: a company's website forms submit leads here. The form key in the URL says which
// company the lead belongs to. No login, so it's rate limited per IP instead.
const router = Router();

const formParams = z.strictObject({ formKey: z.string().regex(/^fk_[\w-]{8,64}$/, 'Invalid form key') });

// POST /api/forms/:formKey/leads
router.post('/:formKey/leads', leadRateLimit, validate({ params: formParams, body: createLeadSchema }), controller.createFormLead);

export default router;
