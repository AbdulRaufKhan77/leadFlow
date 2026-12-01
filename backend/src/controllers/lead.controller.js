import * as leadService from '../services/lead.service.js';
import { queueLeadScore } from '../services/automation.service.js';

// Controllers only translate HTTP <-> service calls.
// Input is already validated (see routes/lead.routes.js); errors go to error.middleware.js.

export async function createLead(req, res) {
  const lead = await leadService.createLead(req.validated.body);
  res.status(201).json({ data: lead });
}

export async function listLeads(req, res) {
  const result = await leadService.listLeads(req.validated.query);
  res.json(result);
}

export async function getLead(req, res) {
  const lead = await leadService.getLeadById(req.validated.params.id);
  res.json({ data: lead });
}

export async function updateLead(req, res) {
  const lead = await leadService.updateLead(req.validated.params.id, req.validated.body);
  res.json({ data: lead });
}

export async function updateLeadStatus(req, res) {
  const lead = await leadService.updateLeadStatus(req.validated.params.id, req.validated.body.status);
  res.json({ data: lead });
}

// Queues a new AI score; the dispatcher picks it up within a few seconds.
export async function scoreLead(req, res) {
  const event = await queueLeadScore(req.validated.params.id);
  res.status(202).json({ data: event });
}
