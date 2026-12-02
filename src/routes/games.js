import { Hono } from 'hono';
import { isValidShot, updateBoard, shotOutcome, isGameComplete } from '@aminuose/arcade-core';
import { getDb } from '../db.js';
import { loadUser, requireUser } from '../middleware/auth.js';
import { validate, shotSchema } from '../validation.js';
import {
  findGame,
  newGameDocument,
  seatOf,
  loadUsers,
  toGameSummary,
  toGameView,
} from '../games.js';

export const gameRoutes = new Hono();

const games = () => getDb().collection('games');

async function viewOf(game, viewerId) {
  return toGameView(game, viewerId, await loadUsers([game]));
}

gameRoutes.get('/', requireUser, async (c) => {
  const user = c.get('user');

  const [open, mine] = await Promise.all([
    games()
      .find({ status: 'waiting', 'players.0.userId': { $ne: user._id } })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray(),
    games().find({ 'players.userId': user._id }).sort({ createdAt: -1 }).limit(50).toArray(),
  ]);

  const users = await loadUsers([...open, ...mine]);
  return c.json(
    {
      open: open.map((game) => toGameSummary(game, user._id, users)),
      mine: mine.map((game) => toGameSummary(game, user._id, users)),
    },
    200
  );
});

gameRoutes.post('/', requireUser, async (c) => {
  const user = c.get('user');
  const game = newGameDocument(user._id);

  const { insertedId } = await games().insertOne(game);
  return c.json({ game: await viewOf({ ...game, _id: insertedId }, user._id) }, 201);
});

gameRoutes.get('/:id', loadUser, async (c) => {
  const user = c.get('user');
  const game = await findGame(c.req.param('id'));
  if (!game) return c.json({ error: 'Game not found' }, 404);

  // Visitors who are not logged in may only look at a game once it is over
  if (!user && game.status !== 'finished') {
    return c.json({ error: 'You need to log in to view a game that is not finished' }, 401);
  }

  // Someone who is not playing may see a game that is waiting or over, but not one in progress
  if (user && game.status === 'playing' && seatOf(game, user._id) === -1) {
    return c.json({ error: 'You are not a player in this game' }, 403);
  }

  return c.json({ game: await viewOf(game, user?._id) }, 200);
});

gameRoutes.post('/:id/players', requireUser, async (c) => {
  const user = c.get('user');
  const game = await findGame(c.req.param('id'));
  if (!game) return c.json({ error: 'Game not found' }, 404);

  if (seatOf(game, user._id) !== -1) {
    return c.json({ error: 'You are already in this game' }, 403);
  }
  if (game.status !== 'waiting') {
    return c.json({ error: 'This game is not waiting for a player' }, 409);
  }

  // The status is part of the filter, so two people joining at once cannot both get the seat
  const joined = await games().findOneAndUpdate(
    { _id: game._id, status: 'waiting' },
    { $set: { 'players.1.userId': user._id, status: 'playing', turn: 0 } },
    { returnDocument: 'after' }
  );
  if (!joined) return c.json({ error: 'This game is not waiting for a player' }, 409);

  return c.json({ game: await viewOf(joined, user._id) }, 201);
});

gameRoutes.post('/:id/shots', requireUser, validate('json', shotSchema), async (c) => {
  const user = c.get('user');
  const { x, y } = c.req.valid('json');

  const game = await findGame(c.req.param('id'));
  if (!game) return c.json({ error: 'Game not found' }, 404);

  const seat = seatOf(game, user._id);
  if (seat === -1) return c.json({ error: 'You are not a player in this game' }, 403);

  if (game.status === 'waiting') {
    return c.json({ error: 'Wait for a second player to join before firing' }, 409);
  }
  if (game.status === 'finished') return c.json({ error: 'This game is over' }, 409);
  if (game.turn !== seat) return c.json({ error: "It is not your turn" }, 409);

  const target = 1 - seat;
  const targetBoard = game.players[target].board;
  if (!isValidShot(targetBoard, x, y)) {
    return c.json({ error: 'You already fired at that square' }, 409);
  }

  const nextBoard = updateBoard(targetBoard, x, y);
  const outcome = shotOutcome(nextBoard, x, y);
  const won = isGameComplete(nextBoard);

  // The filter repeats the turn and the square, so a second request sent at the same
  // moment finds the game already changed and is refused instead of firing twice
  const updated = await games().findOneAndUpdate(
    {
      _id: game._id,
      status: 'playing',
      turn: seat,
      [`players.${target}.board.${y}.${x}.shot`]: false,
    },
    {
      $set: {
        [`players.${target}.board`]: nextBoard,
        turn: won ? null : target,
        status: won ? 'finished' : 'playing',
        winner: won ? seat : null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) return c.json({ error: 'The game changed before your shot landed' }, 409);

  return c.json({ shot: { x, y, ...outcome }, game: await viewOf(updated, user._id) }, 201);
});
