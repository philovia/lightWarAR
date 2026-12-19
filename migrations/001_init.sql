CREATE TABLE IF NOT EXISTS players (
  id BIGSERIAL PRIMARY KEY,
  callsign VARCHAR(18) UNIQUE NOT NULL,
  xp BIGINT NOT NULL DEFAULT 0,
  level INT NOT NULL DEFAULT 1,
  total_kills INT NOT NULL DEFAULT 0,
  total_deaths INT NOT NULL DEFAULT 0,
  total_shots INT NOT NULL DEFAULT 0,
  total_hits INT NOT NULL DEFAULT 0,
  wins INT NOT NULL DEFAULT 0,
  matches_played INT NOT NULL DEFAULT 0,
  best_wave INT NOT NULL DEFAULT 0,
  preferred_gun VARCHAR(16) NOT NULL DEFAULT 'rifle',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id BIGSERIAL PRIMARY KEY,
  room_code VARCHAR(12) NOT NULL,
  game_mode VARCHAR(24) NOT NULL,
  winning_team VARCHAR(12),
  waves_cleared INT NOT NULL DEFAULT 0,
  duration_sec INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS match_participants (
  match_id BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team VARCHAR(12) NOT NULL,
  score INT NOT NULL DEFAULT 0,
  kills INT NOT NULL DEFAULT 0,
  deaths INT NOT NULL DEFAULT 0,
  shots INT NOT NULL DEFAULT 0,
  hits INT NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS achievements (
  code VARCHAR(32) PRIMARY KEY,
  title VARCHAR(64) NOT NULL,
  description VARCHAR(160) NOT NULL
);

CREATE TABLE IF NOT EXISTS player_achievements (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  achievement_code VARCHAR(32) NOT NULL REFERENCES achievements(code) ON DELETE CASCADE,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (player_id, achievement_code)
);

INSERT INTO achievements (code, title, description) VALUES
  ('FIRST_BLOOD', 'First Blood', 'Score your first elimination.'),
  ('SHARPSHOOTER', 'Sharpshooter', 'Reach 40%+ accuracy in a finished match.'),
  ('SURVIVOR_5', 'Wave Breaker', 'Clear wave 5 in Survival mode.'),
  ('VETERAN_10', 'Field Veteran', 'Complete 10 matches.')
ON CONFLICT (code) DO NOTHING;
