const { Pool } = require("pg");

let pool = null;
let dbReady = false;

function isDbEnabled() {
  return Boolean(process.env.DATABASE_URL) && dbReady;
}

async function initDb() {
  if (!process.env.DATABASE_URL) {
    console.log("[DB] No DATABASE_URL configured; running in-memory only.");
    return false;
  }
  const useSsl =
    process.env.PGSSLMODE !== "disable" &&
    process.env.NODE_ENV === "production";
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DB_POOL_MAX) || 5,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });

  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
    dbReady = true;
    console.log("[DB] PostgreSQL connected.");
    return true;
  } catch (err) {
    dbReady = false;
    console.warn("[DB] Connection failed, falling back to memory:", err.message);
    return false;
  }
}

async function upsertPlayerProfile(callsign, preferredGun = "rifle") {
  if (!isDbEnabled()) return null;
  const res = await pool.query(
    `INSERT INTO players (callsign, preferred_gun)
     VALUES ($1, $2)
     ON CONFLICT (callsign) DO UPDATE
       SET updated_at = NOW()
     RETURNING id, callsign, xp, level, total_kills, total_deaths,
               total_shots, total_hits, wins, matches_played, best_wave, preferred_gun`,
    [callsign, preferredGun]
  );
  return res.rows[0] || null;
}

async function getLeaderboard(limit = 10) {
  if (!isDbEnabled()) return [];
  const safeLimit = Math.max(1, Math.min(25, Number(limit) || 10));
  const res = await pool.query(
    `SELECT callsign, level, xp, total_kills, wins, best_wave
     FROM players
     ORDER BY xp DESC, total_kills DESC
     LIMIT $1`,
    [safeLimit]
  );
  return res.rows;
}

async function recordMatchResult(summary) {
  if (!isDbEnabled()) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const matchRes = await client.query(
      `INSERT INTO matches (room_code, game_mode, winning_team, waves_cleared, duration_sec)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        summary.roomCode,
        summary.gameMode,
        summary.winningTeam || null,
        summary.wavesCleared || 0,
        summary.durationSec || 0,
      ]
    );
    const matchId = matchRes.rows[0].id;

    for (const p of summary.players) {
      const playerRow = await client.query(
        `INSERT INTO players (callsign, preferred_gun)
         VALUES ($1, $2)
         ON CONFLICT (callsign) DO UPDATE SET updated_at = NOW()
         RETURNING id, total_kills, matches_played, best_wave`,
        [p.name, p.gun || "rifle"]
      );
      const playerId = playerRow.rows[0].id;
      const xpGain = Math.max(10, p.score + p.kills * 50 + (p.won ? 150 : 0));
      const newBestWave = Math.max(playerRow.rows[0].best_wave, summary.wavesCleared || 0);

      await client.query(
        `INSERT INTO match_participants
           (match_id, player_id, team, score, kills, deaths, shots, hits)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (match_id, player_id) DO NOTHING`,
        [matchId, playerId, p.team, p.score, p.kills, p.deaths, p.shots, p.hits]
      );

      await client.query(
        `UPDATE players
         SET xp = xp + $1,
             level = GREATEST(1, FLOOR(SQRT((xp + $1) / 100.0)) + 1),
             total_kills = total_kills + $2,
             total_deaths = total_deaths + $3,
             total_shots = total_shots + $4,
             total_hits = total_hits + $5,
             wins = wins + $6,
             matches_played = matches_played + 1,
             best_wave = $7,
             preferred_gun = $8,
             updated_at = NOW()
         WHERE id = $9`,
        [
          xpGain,
          p.kills,
          p.deaths,
          p.shots,
          p.hits,
          p.won ? 1 : 0,
          newBestWave,
          p.gun || "rifle",
          playerId,
        ]
      );

      const accuracy = p.shots > 0 ? p.hits / p.shots : 0;
      const unlocks = [];
      if (p.kills >= 1) unlocks.push("FIRST_BLOOD");
      if (p.shots >= 10 && accuracy >= 0.4) unlocks.push("SHARPSHOOTER");
      if ((summary.wavesCleared || 0) >= 5) unlocks.push("SURVIVOR_5");
      if (playerRow.rows[0].matches_played + 1 >= 10) unlocks.push("VETERAN_10");

      for (const code of unlocks) {
        await client.query(
          `INSERT INTO player_achievements (player_id, achievement_code)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [playerId, code]
        );
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    console.warn("[DB] recordMatchResult failed:", err.message);
  } finally {
    client.release();
  }
}

module.exports = {
  initDb,
  isDbEnabled,
  upsertPlayerProfile,
  getLeaderboard,
  recordMatchResult,
};
