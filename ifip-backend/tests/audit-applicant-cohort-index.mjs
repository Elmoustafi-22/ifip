import mongoose from 'mongoose';
import 'dotenv/config';

if (!process.env.MONGO_URI) throw new Error('MONGO_URI is required');
await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
try {
  const collection = mongoose.connection.collection('applicants');
  const duplicates = await collection.aggregate([
    { $match: { cohortId: { $type: 'objectId' } } },
    { $group: { _id: { email: '$email', cohortId: '$cohortId' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'groups' },
  ]).toArray();
  const indexes = await collection.indexes();
  const target = indexes.find(index => index.key?.email === 1 && index.key?.cohortId === 1);
  const legacyUniqueEmail = indexes.some(index => index.unique === true &&
    Object.keys(index.key ?? {}).length === 1 && index.key?.email === 1);
  console.log(JSON.stringify({
    database: mongoose.connection.name,
    applicantCount: await collection.countDocuments(),
    duplicateEmailCohortGroups: duplicates[0]?.groups ?? 0,
    indexPresent: Boolean(target),
    indexUnique: target?.unique === true,
    indexPartial: Boolean(target?.partialFilterExpression),
    legacyUniqueEmail,
  }));
} finally {
  await mongoose.disconnect();
}
