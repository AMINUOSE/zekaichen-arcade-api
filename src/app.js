import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { authRoutes } from './routes/auth.js';
import { gameRoutes } from './routes/games.js';

export const app = new Hono();

app.get('/api/health', (c) => c.json({ status: 'ok' }, 200));

app.route('/api/auth', authRoutes);
app.route('/api/games', gameRoutes);

app.notFound((c) => c.json({ error: 'Not found' }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status);
  }

  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});
