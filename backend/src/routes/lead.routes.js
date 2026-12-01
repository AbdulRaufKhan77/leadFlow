import { Router } from 'express';
import * as controller from '../controllers/lead.controller.js';
import { validate } from '../middleware/validation.middleware.js';
import {
  createLeadSchema,
  leadIdParamsSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
  updateLeadStatusSchema,
} from '../validators/lead.validator.js';

const router = Router();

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

export default router;
