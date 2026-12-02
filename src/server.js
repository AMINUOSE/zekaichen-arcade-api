import 'dotenv/config';
import { serve } from '@hono/node-server';
import { app } from './app.js';
import { connectDb } from './db.js';

if (!process.env.MONGODB_URI || process.env.MONGODB_URI.startsWith('PASTE_')) {
  console.error('MONGODB_URI is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

await connectDb();

const port = Number(process.env.PORT) || 3000;
serve({ fetch: app.fetch, port }, () => {
  console.log(`API listening on port ${port}`);
});
