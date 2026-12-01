#!/usr/bin/env bash
# Imports the LeadFlow workflow and its webhook credential into the n8n container,
# publishes the workflow, and restarts n8n so the webhook goes live.
# Safe to re-run: it overwrites the same workflow/credential IDs.
#
#   ./n8n/setup.sh
#
# The webhook secret is read from backend/.env (N8N_WEBHOOK_SECRET) so it lives in one place.
set -euo pipefail
cd "$(dirname "$0")/.."

CONTAINER=leadflow-n8n
WORKFLOW_ID=LeadFlowNewLead1

SECRET=$(grep -E '^N8N_WEBHOOK_SECRET=' backend/.env | cut -d= -f2-)
if [ -z "$SECRET" ] || [ "$SECRET" = "change-me" ]; then
  echo "Set N8N_WEBHOOK_SECRET in backend/.env first (openssl rand -hex 32)" >&2
  exit 1
fi

echo "→ importing credential 'LeadFlow Webhook Secret'"
# Piped through stdin so the secret never lands in a file on the host.
printf '[{"id":"LeadFlowWebhook1","name":"LeadFlow Webhook Secret","type":"httpHeaderAuth","data":{"name":"X-LeadFlow-Secret","value":"%s"}}]' "$SECRET" |
  docker exec -i "$CONTAINER" sh -c 'cat > /tmp/cred.json && n8n import:credentials --input=/tmp/cred.json; status=$?; rm -f /tmp/cred.json; exit $status'

echo "→ importing credential 'LeadFlow SMTP (Mailpit)'"
# Local test mail server from docker-compose; no username/password needed.
# NOTE: re-running this script resets the credential to Mailpit. To send real email,
# edit the credential in the n8n UI (Credentials → LeadFlow SMTP) and don't re-run this.
printf '[{"id":"LeadFlowSmtpMail","name":"LeadFlow SMTP (Mailpit)","type":"smtp","data":{"user":"","password":"","host":"mailpit","port":1025,"secure":false,"disableStartTls":true}}]' |
  docker exec -i "$CONTAINER" sh -c 'cat > /tmp/smtp.json && n8n import:credentials --input=/tmp/smtp.json; status=$?; rm -f /tmp/smtp.json; exit $status'

echo "→ importing workflow"
docker exec -i "$CONTAINER" sh -c 'cat > /tmp/wf.json && n8n import:workflow --input=/tmp/wf.json; status=$?; rm -f /tmp/wf.json; exit $status' \
  < n8n/workflows/lead-created.json

echo "→ publishing workflow"
docker exec "$CONTAINER" n8n publish:workflow --id="$WORKFLOW_ID"

echo "→ restarting n8n to activate the webhook"
docker restart "$CONTAINER" >/dev/null
for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER")" = healthy ] && break
  sleep 2
done
echo "✓ done. Webhook: POST http://localhost:<N8N_HOST_PORT>/webhook/leadflow/lead-created"
