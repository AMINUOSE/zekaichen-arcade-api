import { MongoClient } from 'mongodb';

let client;
let db;

/** Connects to MongoDB once and makes sure the indexes the app relies on exist. */
export async function connectDb() {
  if (db) return db;

  client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  db = client.db(process.env.DB_NAME || 'arcade');

  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('sessions').createIndex({ tokenHash: 1 }, { unique: true });
  await db.collection('games').createIndex({ status: 1, createdAt: -1 });
  await db.collection('games').createIndex({ 'players.userId': 1, createdAt: -1 });
  // MongoDB deletes a session once its expiresAt has passed
  await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  return db;
}

export function getDb() {
  if (!db) throw new Error('Database is not connected yet');
  return db;
}

export async function closeDb() {
  await client?.close();
  client = undefined;
  db = undefined;
}
