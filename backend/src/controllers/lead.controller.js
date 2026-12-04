import * as leadService from '../services/lead.service.js';
import { queueLeadScore } from '../services/automation.service.js';
import { companyForFormKey } from '../services/company.service.js';
import { AppError } from '../middleware/error.middleware.js';

// Controllers only translate HTTP <-> service calls.
// Input is already validated (see routes/lead.routes.js); errors go to error.middleware.js.
// req.user.companyId (set by requireAuth) decides whose leads are read or changed.

// POST /api/leads: add a lead by hand or from a script (logged in / API key).
export async function createLead(req, res) {
  const lead = await leadService.createLead(req.user.companyId, req.validated.body);
  res.status(201).json({ data: lead });
}

// POST /api/forms/:formKey/leads: public, for the company's website forms.
// Returns only the id: the visitor who filled in the form doesn't need anything else.
export async function createFormLead(req, res) {
  const company = await companyForFormKey(req.validated.params.formKey);
  if (!company) throw new AppError(404, 'FORM_NOT_FOUND', 'Unknown form key');
  const lead = await leadService.createLead(company._id, req.validated.body);
  res.status(201).json({ data: { id: lead._id } });
}

export async function listLeads(req, res) {
  const result = await leadService.listLeads(req.user.companyId, req.validated.query);
  res.json(result);
}

export async function getLead(req, res) {
  const lead = await leadService.getLeadById(req.user.companyId, req.validated.params.id);
  res.json({ data: lead });
}

export async function updateLead(req, res) {
  const lead = await leadService.updateLead(req.user.companyId, req.validated.params.id, req.validated.body, req.user.name);
  res.json({ data: lead });
}

export async function updateLeadStatus(req, res) {
  const lead = await leadService.updateLeadStatus(req.user.companyId, req.validated.params.id, req.validated.body.status, req.user.name);
  res.json({ data: lead });
}

// Queues a new AI score; the dispatcher picks it up within a few seconds.
export async function scoreLead(req, res) {
  const event = await queueLeadScore(req.user.companyId, req.validated.params.id);
  res.status(202).json({ data: event });
}

export async function contactLead(req, res) {
  const lead = await leadService.contactLead(req.user.companyId, req.validated.params.id, req.validated.body, req.user.name);
  res.json({ data: lead });
}

export async function addNote(req, res) {
  const lead = await leadService.addNote(req.user.companyId, req.validated.params.id, req.validated.body.text, req.user.name);
  res.status(201).json({ data: lead });
}
