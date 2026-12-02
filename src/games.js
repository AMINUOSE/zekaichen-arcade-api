import { ObjectId } from 'mongodb';
import { createRandomBoard, hideShips } from '@aminuose/arcade-core';
import { getDb } from './db.js';

const ID_PATTERN = /^[0-9a-f]{24}$/i;

/** The game with this id, or null if the id is not valid or no such game exists. */
export async function findGame(id) {
  if (!ID_PATTERN.test(id)) return null;
  return getDb().collection('games').findOne({ _id: new ObjectId(id) });
}

/**
 * A new waiting game. Both fleets are placed now, so the second seat already has a
 * board when someone joins. Seat 0 is the creator and moves first.
 */
export function newGameDocument(creatorId, random = Math.random) {
  return {
    status: 'waiting',
    createdAt: new Date(),
    players: [
      { userId: creatorId, board: createRandomBoard(random) },
      { userId: null, board: createRandomBoard(random) },
    ],
    turn: null,
    winner: null,
  };
}

/** Which seat (0 or 1) a user holds in a game, or -1 if they are not playing. */
export function seatOf(game, userId) {
  if (!userId) return -1;
  return game.players.findIndex((player) => player.userId?.equals(userId));
}

/** A public name for a player. Emails stay private, so only the part before the @ is shown. */
const usernameOf = (user) => user.email.split('@')[0];

/** Looks up the users in some games, as a Map of id string to user. */
export async function loadUsers(games) {
  const ids = games.flatMap((game) => game.players.map((player) => player.userId)).filter(Boolean);
  const users = await getDb().collection('users').find({ _id: { $in: ids } }).toArray();
  return new Map(users.map((user) => [user._id.toString(), user]));
}

function playersView(game, users) {
  return game.players.map((player) => {
    if (!player.userId) return null;
    const user = users.get(player.userId.toString());
    return { id: player.userId.toString(), username: user ? usernameOf(user) : 'unknown' };
  });
}

function summaryFields(game, viewerId, users) {
  const seat = seatOf(game, viewerId);
  const finished = game.status === 'finished';

  return {
    id: game._id.toString(),
    status: game.status,
    createdAt: game.createdAt,
    players: playersView(game, users),
    you: seat === -1 ? null : seat,
    turn: game.turn,
    yourTurn: game.status === 'playing' && seat !== -1 && game.turn === seat,
    winner: game.winner,
    result: finished && seat !== -1 ? (game.winner === seat ? 'won' : 'lost') : null,
  };
}

/** A game for the list: who is in it and where it stands, with no boards. */
export function toGameSummary(game, viewerId, users) {
  return summaryFields(game, viewerId, users);
}

/**
 * A game as one viewer may see it. Only the owner of a board ever receives its unhit
 * ships: a player gets their own board in full and the opponent's through hideShips,
 * and anyone else gets both boards through hideShips.
 */
export function toGameView(game, viewerId, users) {
  const seat = seatOf(game, viewerId);
  const hidden = game.players.map((player) => hideShips(player.board));
  const view = summaryFields(game, viewerId, users);

  if (seat === -1) {
    return { ...view, yourBoard: null, opponentBoard: null, boards: hidden };
  }

  return {
    ...view,
    yourBoard: game.players[seat].board,
    opponentBoard: hidden[1 - seat],
    boards: null,
  };
}
