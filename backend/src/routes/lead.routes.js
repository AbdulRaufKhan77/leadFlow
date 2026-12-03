import { Router } from 'express';
import * as controller from '../controllers/lead.controller.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { leadRateLimit } from '../middleware/rateLimit.middleware.js';
import {
  addNoteSchema,
  contactLeadSchema,
  createLeadSchema,
  leadIdParamsSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
  updateLeadStatusSchema,
} from '../validators/lead.validator.js';

const router = Router();

// Public: website forms submit leads here. Rate limited per IP instead of needing a key.
router.post('/', leadRateLimit, validate({ body: createLeadSchema }), controller.createLead);

// Everything below needs a logged-in user (dashboard) or the X-API-Key header.
router.use(requireAuth);

router.get('/', validate({ query: listLeadsQuerySchema }), controller.listLeads);
router.get('/:id', validate({ params: leadIdParamsSchema }), controller.getLead);
router.patch('/:id', validate({ params: leadIdParamsSchema, body: updateLeadSchema }), controller.updateLead);
router.patch(
  '/:id/status',
  validate({ params: leadIdParamsSchema, body: updateLeadStatusSchema }),
  controller.updateLeadStatus,
);
router.post('/:id/score', validate({ params: leadIdParamsSchema }), controller.scoreLead);
router.post('/:id/contact', validate({ params: leadIdParamsSchema, body: contactLeadSchema }), controller.contactLead);
router.post('/:id/notes', validate({ params: leadIdParamsSchema, body: addNoteSchema }), controller.addNote);

export default router;
