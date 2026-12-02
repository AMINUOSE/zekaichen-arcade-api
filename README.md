# zekaichen-arcade-api

The backend for the Battleship game in [zekaichen-arcade](https://github.com/AMINUOSE/zekaichen-arcade). It is a [Hono](https://hono.dev) app on Node that stores users, sessions, and games in MongoDB.

The API is only meant to be called by the SvelteKit server of the frontend, never directly from a browser. The server owns every ship position, whose turn it is, and every hit and miss, and it never sends one player's unhit ships to the other. The rules of the game come from the npm package [`@aminuose/arcade-core`](https://www.npmjs.com/package/@aminuose/arcade-core).

## Run it

```sh
npm install
npm run dev
```

Before `npm run dev`, create a file named `.env` in the project folder with these variables:

| Variable | What it is |
| --- | --- |
| `MONGODB_URI` | The MongoDB connection string (keep it secret) |
| `DB_NAME` | The database to use, `arcade` by default |
| `PORT` | The port to listen on, `3000` by default |

`.env` is ignored by git. Tests use their own databases (`arcade_test_auth` and `arcade_test_games`) on the same cluster:

```sh
npm test
```

## How it works

**Accounts.** Passwords are hashed with bcrypt before they reach the database, and the unique index on `email` makes duplicates impossible at the database level.

**Sessions.** `POST /api/auth/login` creates a session and returns a random `token`. The SvelteKit server keeps it in a cookie and sends it back on every request as `Authorization: Bearer <token>`. Only a hash of the token is stored, sessions last 7 days, and logging out deletes the session, so the token stops working immediately.

**Boards.** A board is 10×10, read as `board[y][x]`. Each cell is `{ ship, shot }`, where `ship` is a ship name or `null` and `shot` says whether the square was fired at. A player receives their own board in full and the opponent's through `hideShips`, so unhit ships are never in a response. A ship's name only appears on the opponent's board once it is sunk. Anyone else viewing a game gets both boards through `hideShips`.

**Seats.** The creator of a game is seat `0` and moves first, and the player who joins is seat `1`. Turns alternate after every shot.

Every error is JSON shaped like `{ "error": "message" }`. A `400` also has `details`, a list of `{ field, message }`.

## Endpoints

### `GET /api/health`

`200` with `{ "status": "ok" }`.

### Authentication

#### `POST /api/auth/signup`

Creates an account.

```json
{ "email": "ada@example.com", "password": "at least 8 characters" }
```

| Status | Meaning |
| --- | --- |
| `201` | Created. Body: `{ "user": { "id", "email" } }` |
| `400` | The email is not valid, or the password is shorter than 8 or longer than 72 characters |
| `409` | An account with this email already exists |

#### `POST /api/auth/login`

Checks the email and password and starts a session.

```json
{ "email": "ada@example.com", "password": "..." }
```

| Status | Meaning |
| --- | --- |
| `200` | Body: `{ "user": { "id", "email" }, "token", "expiresAt" }` |
| `400` | The body is not valid |
| `401` | Wrong email or password (the answer is the same for both) |

#### `POST /api/auth/logout`

Ends the current session. Needs `Authorization: Bearer <token>`.

| Status | Meaning |
| --- | --- |
| `200` | Body: `{ "message": "Logged out" }` |
| `401` | No valid session |

#### `GET /api/auth/me`

Returns the logged-in user. Needs `Authorization: Bearer <token>`.

| Status | Meaning |
| --- | --- |
| `200` | Body: `{ "user": { "id", "email" } }` |
| `401` | No valid session |

### Games

A **game summary** has `id`, `status` (`waiting`, `playing`, or `finished`), `createdAt`, `players` (two entries of `{ id, username }`, the second `null` until someone joins), `you` (your seat, or `null`), `turn` (the seat to move, or `null`), `yourTurn`, `winner` (a seat or `null`), and `result` (`won` or `lost` once a game you played has finished, otherwise `null`). Usernames are the part of the email before the `@`.

A **game** is a summary plus the boards:

| Viewer | `yourBoard` | `opponentBoard` | `boards` |
| --- | --- | --- | --- |
| A player | Their own board, in full | The opponent's board, ships hidden | `null` |
| Anyone else | `null` | `null` | Both boards, ships hidden |

#### `GET /api/games`

Lists the games waiting for a second player that were created by someone else (`open`), and the games you are playing in (`mine`). Newest first, up to 50 of each. Needs a login.

| Status | Meaning |
| --- | --- |
| `200` | Body: `{ "open": [summary], "mine": [summary] }` |
| `401` | No valid session |

#### `POST /api/games`

Creates a game. Both fleets are placed randomly now, and you are seat `0`. Needs a login.

| Status | Meaning |
| --- | --- |
| `201` | Body: `{ "game": game }` |
| `401` | No valid session |

#### `GET /api/games/:id`

Returns one game. A logged-in player sees their own board and the opponent's with ships hidden. Visitors who are not logged in may only view a game that is finished.

| Status | Meaning |
| --- | --- |
| `200` | Body: `{ "game": game }` |
| `401` | Not logged in, and the game is not finished |
| `403` | Logged in but not a player, and the game is in progress |
| `404` | No such game |

#### `POST /api/games/:id/players`

Joins a waiting game as the second player. The game starts and the creator moves first. Needs a login.

| Status | Meaning |
| --- | --- |
| `201` | Body: `{ "game": game }` |
| `401` | No valid session |
| `403` | You are already in this game, including your own |
| `404` | No such game |
| `409` | The game is not waiting for a player |

#### `POST /api/games/:id/shots`

Fires at a square on the opponent's board. `x` is the column and `y` is the row, both from 0 to 9. Needs a login.

```json
{ "x": 3, "y": 4 }
```

| Status | Meaning |
| --- | --- |
| `201` | Body: `{ "shot": { "x", "y", "result", "ship"? }, "game": game }` |
| `400` | `x` or `y` is missing, not a whole number, or off the board |
| `401` | No valid session |
| `403` | You are not a player in this game |
| `404` | No such game |
| `409` | The game has not started or is over, it is not your turn, you already fired at that square, or the game changed before your shot landed |

`result` is `miss`, `hit`, or `sunk`. `ship` is the name of the ship, and it is only included when the result is `sunk`. When a shot sinks the last ship, the game becomes `finished`, `winner` is set, and nobody can fire again.
