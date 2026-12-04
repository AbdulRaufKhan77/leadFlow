import { createHash, randomBytes } from 'node:crypto';
import { Company } from '../models/Company.js';

// Creates a company with a new form key and API key.
// Returns { company, apiKey }: the plain API key exists only here, so show it to the user now.
// Pass `apiKey` to keep an existing key (used when migrating the old API_KEY from .env).
export async function createCompany({ name, apiKey = newApiKey() }) {
  const company = await Company.create({ name, formKey: newFormKey(), apiKeyHash: hashApiKey(apiKey) });
  return { company, apiKey };
}

// The company behind a website form, or null.
export function companyForFormKey(formKey) {
  return Company.findOne({ formKey }).lean();
}

// The company an API key belongs to, or null. Looking up the hash (not the key) means the
// database never compares the secret itself, so there's no timing leak to worry about.
export function companyForApiKey(apiKey) {
  return Company.findOne({ apiKeyHash: hashApiKey(apiKey) }).lean();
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
