import { createHash, randomBytes } from 'node:crypto';
import { Company } from '../models/Company.js';
import { AppError } from '../middleware/error.middleware.js';

// Creates a company with a new form key and API key.
// Returns { company, apiKey }: the plain API key exists only here, so show it to the user now.
// Pass `apiKey` to keep an existing key (used when migrating the old API_KEY from .env).
// `settings`: any of description, salesEmails, followUpsEnabled, followUpDelaysMinutes.
export async function createCompany({ name, apiKey = newApiKey(), ...settings }) {
  const company = await Company.create({ ...settings, name, formKey: newFormKey(), apiKeyHash: hashApiKey(apiKey) });
  return { company, apiKey };
}

// The company as a plain object, with defaults filled in for settings it doesn't have yet
// (companies created before a setting existed). Use this, not .lean(), when reading settings.
export async function getCompany(companyId) {
  const company = await Company.findById(companyId);
  return company ? company.toObject() : null;
}

// What the Settings page shows. Never includes the API key or its hash.
export function settingsView(company, publicBaseUrl) {
  return {
    id: String(company._id),
    name: company.name,
    description: company.description,
    salesEmails: company.salesEmails,
    followUpsEnabled: company.followUpsEnabled,
    followUpDelaysMinutes: company.followUpDelaysMinutes,
    formKey: company.formKey,
    formUrl: `${publicBaseUrl}/api/forms/${company.formKey}/leads`,
    // Ready-made form page to share as a link (routes/hostedForm.routes.js).
    hostedFormUrl: `${publicBaseUrl}/f/${company.formKey}`,
  };
}

export async function updateSettings(companyId, changes) {
  const company = await Company.findByIdAndUpdate(companyId, { $set: changes }, { returnDocument: 'after', runValidators: true });
  if (!company) throw new AppError(404, 'NOT_FOUND', 'Company not found');
  return company.toObject();
}

// Makes a new API key; the old one stops working at once. Returns the new key (shown only once).
export async function rotateApiKey(companyId) {
  const apiKey = newApiKey();
  const result = await Company.updateOne({ _id: companyId }, { $set: { apiKeyHash: hashApiKey(apiKey) } });
  if (result.matchedCount === 0) throw new AppError(404, 'NOT_FOUND', 'Company not found');
  return apiKey;
}

// The company behind a website form, or null. A company waiting for approval has no working form.
export function companyForFormKey(formKey) {
  return Company.findOne({ formKey, status: { $ne: 'pending' } }).lean();
}

// The company an API key belongs to, or null. Looking up the hash (not the key) means the
// database never compares the secret itself, so there's no timing leak to worry about.
export function companyForApiKey(apiKey) {
  return Company.findOne({ apiKeyHash: hashApiKey(apiKey), status: { $ne: 'pending' } }).lean();
}

export function hashApiKey(apiKey) {
  return createHash('sha256').update(apiKey).digest('hex');
}

function newFormKey() {
  return `fk_${randomBytes(12).toString('base64url')}`;
}

function newApiKey() {
  return `lf_${randomBytes(32).toString('base64url')}`;
}
