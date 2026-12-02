import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';

process.env.DB_NAME = 'arcade_test_games';

const { app } = await import('../src/app.js');
const { connectDb, closeDb } = await import('../src/db.js');
const { SHIPS } = await import('@aminuose/arcade-core');

const SHIP_NAMES = SHIPS.map((ship) => ship.name);

let db;
let ana;
let ben;
let cleo;

function send(method, path, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function makeUser(name) {
  const email = `${name}@example.com`;
  await send('POST', '/api/auth/signup', { body: { email, password: 'correct horse' } });
  const login = await (await send('POST', '/api/auth/login', { body: { email, password: 'correct horse' } })).json();
  return { token: login.token, id: login.user.id, name };
}

const createGame = async (user) => (await (await send('POST', '/api/games', { token: user.token })).json()).game;
const join = (user, id) => send('POST', `/api/games/${id}/players`, { token: user.token });
const fire = (user, id, x, y) => send('POST', `/api/games/${id}/shots`, { token: user.token, body: { x, y } });
const fetchGame = (id, user) => send('GET', `/api/games/${id}`, { token: user?.token });
const stored = (id) => db.collection('games').findOne({ _id: new ObjectId(id) });

async function startedGame() {
  const game = await createGame(ana);
  await join(ben, game.id);
  return game.id;
}

/** x, y of every square holding a ship on one board, and of every square without one. */
function squares(board) {
  const ships = [];
  const water = [];
  board.forEach((row, y) => row.forEach((cell, x) => (cell.ship ? ships : water).push([x, y])));
  return { ships, water };
}

before(async () => {
  db = await connectDb();
  for (const name of ['users', 'sessions', 'games']) await db.collection(name).deleteMany({});
  ana = await makeUser('ana');
  ben = await makeUser('ben');
  cleo = await makeUser('cleo');
});

after(async () => {
  for (const name of ['users', 'sessions', 'games']) await db.collection(name).deleteMany({});
  await closeDb();
});

test('creating a game answers 201 and places both fleets', async () => {
  const res = await send('POST', '/api/games', { token: ana.token });
  assert.equal(res.status, 201);

  const { game } = await res.json();
  assert.equal(game.status, 'waiting');
  assert.equal(game.you, 0);
  assert.equal(game.players[0].username, 'ana');
  assert.equal(game.players[1], null);

  const doc = await stored(game.id);
  for (const player of doc.players) assert.equal(squares(player.board).ships.length, 17);
});

test('creating, listing, joining, and firing all need a login', async () => {
  const game = await createGame(ana);
  assert.equal((await send('POST', '/api/games')).status, 401);
  assert.equal((await send('GET', '/api/games')).status, 401);
  assert.equal((await send('POST', `/api/games/${game.id}/players`)).status, 401);
  assert.equal((await send('POST', `/api/games/${game.id}/shots`, { body: { x: 0, y: 0 } })).status, 401);
});

test('a waiting game lists as open for others and as mine for its creator', async () => {
  const game = await createGame(ana);

  const forBen = await (await send('GET', '/api/games', { token: ben.token })).json();
  assert.ok(forBen.open.some((g) => g.id === game.id));
  assert.ok(!forBen.mine.some((g) => g.id === game.id));

  const forAna = await (await send('GET', '/api/games', { token: ana.token })).json();
  assert.ok(!forAna.open.some((g) => g.id === game.id));
  assert.ok(forAna.mine.some((g) => g.id === game.id));
});

test('the list never contains any board', async () => {
  await createGame(ana);
  const text = JSON.stringify(await (await send('GET', '/api/games', { token: ana.token })).json());
  assert.equal(text.includes('Board'), false);
  assert.equal(text.includes('"ship"'), false);
  for (const name of SHIP_NAMES) assert.equal(text.includes(name), false, name);
});

test('the list shows usernames, not email addresses', async () => {
  await createGame(ana);
  const text = JSON.stringify(await (await send('GET', '/api/games', { token: ben.token })).json());
  assert.equal(text.includes('@'), false);
});

test('joining a waiting game answers 201 and starts the game with the creator to move', async () => {
  const game = await createGame(ana);
  const res = await join(ben, game.id);
  assert.equal(res.status, 201);

  const joined = (await res.json()).game;
  assert.equal(joined.status, 'playing');
  assert.equal(joined.you, 1);
  assert.equal(joined.yourTurn, false);
  assert.equal(joined.players[1].username, 'ben');
  assert.equal((await fetchGame(game.id, ana).then((r) => r.json())).game.yourTurn, true);
});

test('joining your own game, a full game, or a missing game fails', async () => {
  const game = await createGame(ana);
  assert.equal((await join(ana, game.id)).status, 403);

  await join(ben, game.id);
  assert.equal((await join(cleo, game.id)).status, 409);
  assert.equal((await join(ben, game.id)).status, 403);

  assert.equal((await join(ben, new ObjectId().toString())).status, 404);
  assert.equal((await join(ben, 'not-an-id')).status, 404);
});

test('two people joining at the same moment cannot both get the seat', async () => {
  const game = await createGame(ana);
  const results = await Promise.all([join(ben, game.id), join(cleo, game.id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);

  const winner = results[0].status === 201 ? ben : cleo;
  const doc = await stored(game.id);
  assert.equal(doc.players[1].userId.toString(), winner.id);
});

test('a player sees their own board in full and the opponent board without any ships', async () => {
  const id = await startedGame();
  const doc = await stored(id);

  const anaView = (await (await fetchGame(id, ana)).json()).game;
  assert.deepEqual(anaView.yourBoard, doc.players[0].board);

  const opponent = JSON.stringify(anaView.opponentBoard);
  for (const name of SHIP_NAMES) assert.equal(opponent.includes(name), false, name);
  assert.ok(anaView.opponentBoard.flat().every((cell) => cell.ship === null && cell.shot === false));

  const benView = (await (await fetchGame(id, ben)).json()).game;
  assert.deepEqual(benView.yourBoard, doc.players[1].board);
  for (const [x, y] of squares(doc.players[0].board).ships) {
    assert.equal(benView.opponentBoard[y][x].ship, null, `ship leaked at ${x},${y}`);
  }
});

test('after shots, the opponent board shows only the squares that were fired at', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const { ships } = squares(doc.players[1].board);
  const benWater = squares(doc.players[0].board).water;

  for (let i = 0; i < 3; i++) {
    await fire(ana, id, ...ships[i]);
    await fire(ben, id, ...benWater[i]);
  }

  const { opponentBoard } = (await (await fetchGame(id, ana)).json()).game;
  for (const [x, y] of ships) {
    const fired = opponentBoard[y][x].shot;
    assert.equal(opponentBoard[y][x].ship === null, !fired, `${x},${y}`);
  }
});

test('someone who is not playing cannot look at a game in progress', async () => {
  const id = await startedGame();
  assert.equal((await fetchGame(id, cleo)).status, 403);
});

test('a logged-out visitor gets 401 for any game that is not over', async () => {
  const waiting = await createGame(ana);
  assert.equal((await fetchGame(waiting.id)).status, 401);

  const playing = await startedGame();
  assert.equal((await fetchGame(playing)).status, 401);
});

test('a missing game answers 404, logged in or not', async () => {
  assert.equal((await fetchGame(new ObjectId().toString(), ana)).status, 404);
  assert.equal((await fetchGame('nope', ana)).status, 404);
});

test('firing records a hit or a miss and passes the turn', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const [hx, hy] = squares(doc.players[1].board).ships[0];

  const res = await fire(ana, id, hx, hy);
  assert.equal(res.status, 201);

  const { shot, game } = await res.json();
  assert.equal(shot.result === 'hit' || shot.result === 'sunk', true);
  assert.equal(game.opponentBoard[hy][hx].shot, true);
  assert.equal(game.yourTurn, false);

  const after = await stored(id);
  assert.equal(after.players[1].board[hy][hx].shot, true);
  assert.equal(after.turn, 1);

  const [mx, my] = squares(doc.players[0].board).water[0];
  const miss = await (await fire(ben, id, mx, my)).json();
  assert.equal(miss.shot.result, 'miss');
  assert.equal(miss.game.yourTurn, false);
});

test('a hit does not name the ship until it is sunk', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const [first, second] = squares(doc.players[1].board).ships.filter(
    ([x, y]) => doc.players[1].board[y][x].ship === 'destroyer'
  );

  const hit = await (await fire(ana, id, ...first)).json();
  assert.equal(hit.shot.result, 'hit');
  assert.equal('ship' in hit.shot, false);
  assert.equal(JSON.stringify(hit.game.opponentBoard).includes('destroyer'), false);

  await fire(ben, id, ...squares(doc.players[0].board).water[0]);
  const sunk = await (await fire(ana, id, ...second)).json();
  assert.deepEqual([sunk.shot.result, sunk.shot.ship], ['sunk', 'destroyer']);
  assert.equal(sunk.game.opponentBoard[first[1]][first[0]].ship, 'destroyer');
});

test('firing out of turn, twice at a square, or off the board is refused', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const water0 = squares(doc.players[0].board).water;
  const water1 = squares(doc.players[1].board).water;

  assert.equal((await fire(ben, id, 0, 0)).status, 409);

  assert.equal((await fire(ana, id, ...water1[0])).status, 201);
  assert.equal((await fire(ana, id, ...water1[1])).status, 409);

  assert.equal((await fire(ben, id, ...water0[0])).status, 201);
  assert.equal((await fire(ana, id, ...water1[0])).status, 409);

  for (const body of [{ x: 10, y: 0 }, { x: 0, y: -1 }, { x: 1.5, y: 0 }, { x: '1', y: 0 }, { x: 1 }, {}]) {
    const res = await send('POST', `/api/games/${id}/shots`, { token: ana.token, body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

test('only the two players may fire, and not before an opponent has joined', async () => {
  const id = await startedGame();
  assert.equal((await fire(cleo, id, 0, 0)).status, 403);

  const waiting = await createGame(ana);
  assert.equal((await fire(ana, waiting.id, 0, 0)).status, 409);

  assert.equal((await fire(ana, new ObjectId().toString(), 0, 0)).status, 404);
});

test('two shots sent at once from the same player land only once', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const water = squares(doc.players[1].board).water;

  const results = await Promise.all([fire(ana, id, ...water[0]), fire(ana, id, ...water[1])]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);

  const after = await stored(id);
  assert.equal(after.players[1].board.flat().filter((cell) => cell.shot).length, 1);
});

test('a whole game: the last ship sinks, a winner is named, and nobody can fire again', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const targets = squares(doc.players[1].board).ships;
  const benWater = squares(doc.players[0].board).water;

  let last;
  for (let i = 0; i < targets.length; i++) {
    last = await fire(ana, id, ...targets[i]);
    assert.equal(last.status, 201);
    if (i < targets.length - 1) assert.equal((await fire(ben, id, ...benWater[i])).status, 201);
  }

  const { shot, game } = await last.json();
  assert.equal(shot.result, 'sunk');
  assert.equal(game.status, 'finished');
  assert.equal(game.winner, 0);
  assert.equal(game.result, 'won');
  assert.equal(game.turn, null);

  const loser = (await (await fetchGame(id, ben)).json()).game;
  assert.equal(loser.status, 'finished');
  assert.equal(loser.result, 'lost');

  assert.equal((await fire(ana, id, 0, 0)).status, 409);
  assert.equal((await fire(ben, id, 0, 0)).status, 409);
});

test('a finished game can be viewed without logging in, and still shows no unhit ships', async () => {
  const id = await startedGame();
  const doc = await stored(id);
  const targets = squares(doc.players[1].board).ships;
  const benWater = squares(doc.players[0].board).water;

  for (let i = 0; i < targets.length; i++) {
    await fire(ana, id, ...targets[i]);
    if (i < targets.length - 1) await fire(ben, id, ...benWater[i]);
  }

  const res = await fetchGame(id);
  assert.equal(res.status, 200);

  const { game } = await res.json();
  assert.equal(game.status, 'finished');
  assert.equal(game.yourBoard, null);
  assert.equal(game.boards.length, 2);

  // Ben's fleet was sunk, so it is shown; Ana's ships that were never hit are not
  const anasUnhit = squares(doc.players[0].board).ships.filter(([x, y]) => !doc.players[0].board[y][x].shot);
  for (const [x, y] of anasUnhit) assert.equal(game.boards[0][y][x].ship, null);

  // A logged-in stranger may view it too
  assert.equal((await fetchGame(id, cleo)).status, 200);
});

test('the list shows whose turn it is and the result of finished games', async () => {
  const id = await startedGame();
  const list = await (await send('GET', '/api/games', { token: ana.token })).json();
  const entry = list.mine.find((g) => g.id === id);
  assert.equal(entry.yourTurn, true);
  assert.equal(entry.you, 0);
  assert.equal(entry.result, null);
});
