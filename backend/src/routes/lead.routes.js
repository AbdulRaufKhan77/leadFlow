import { Router } from 'express';
import * as controller from '../controllers/lead.controller.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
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

// Everything here needs a logged-in user (dashboard) or the company's X-API-Key header,
// and only touches that company's leads. Website forms use POST /api/forms/:formKey/leads.
router.use(requireAuth);

router.post('/', validate({ body: createLeadSchema }), controller.createLead);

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
