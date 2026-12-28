const admin = db.getSiblingDB('admin');
if (!admin.auth(process.env.MONGO_INITDB_ROOT_USERNAME, process.env.MONGO_INITDB_ROOT_PASSWORD)) {
  throw new Error('Local MongoDB root authentication failed');
}
try {
  rs.status();
} catch (error) {
  if (error.code !== 94 && error.codeName !== 'NotYetInitialized') throw error;
  const result = rs.initiate({ _id: 'ifiptest', members: [{ _id: 0, host: 'localhost:27017' }] });
  if (!result.ok) throw new Error('Replica set initialization failed');
}
for (let attempt = 0; attempt < 60 && !db.hello().isWritablePrimary; attempt++) sleep(1000);
if (!db.hello().isWritablePrimary) throw new Error('Replica set did not become primary');
const local = db.getSiblingDB('ifip_local_test');
if (!local.getUser(process.env.LOCAL_MONGO_APP_USER)) {
  local.createUser({
    user: process.env.LOCAL_MONGO_APP_USER,
    pwd: process.env.LOCAL_MONGO_APP_PASSWORD,
    roles: [{ role: 'readWrite', db: 'ifip_local_test' }]
  });
}
print('Local replica set and application user are ready.');
