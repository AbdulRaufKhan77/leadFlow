// Runs once, on first start with an empty mongo_data volume (via mongosh).
// Creates the application user with readWrite on the app database only,
// so the backend never connects as root.
const dbName = process.env.MONGO_APP_DB;
const username = process.env.MONGO_APP_USERNAME;
const password = process.env.MONGO_APP_PASSWORD;

if (!dbName || !username || !password) {
  throw new Error('MONGO_APP_DB, MONGO_APP_USERNAME and MONGO_APP_PASSWORD are required');
}

db.getSiblingDB(dbName).createUser({
  user: username,
  pwd: password,
  roles: [{ role: 'readWrite', db: dbName }],
});

print(`Created application user "${username}" on database "${dbName}"`);
