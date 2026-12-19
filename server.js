const path = require("path");
const fs = require("fs");
const http = require("http");
const express = require("express");
const WebSocket = require("ws");

const PORT = Number(process.env.PORT) || 8080;
const MAX_ROOMS = 200;
const MAX_PLAYERS_PER_ROOM = 6;
const MAX_MESSAGE_BYTES = 4096;

const GUN_SPECS = {
  rifle: { cooldownMs: 140, damage: 25, shieldDamage: 10, scoreHit: 15 },
  scatter: { cooldownMs: 520, damage: 30, shieldDamage: 12, scoreHit: 20 },
  carbine: { cooldownMs: 90, damage: 14, shieldDamage: 6, scoreHit: 10 },
  arc: { cooldownMs: 380, damage: 35, shieldDamage: 18, scoreHit: 25 },
};

const app = express();
const publicDir = path.join(__dirname, "public");
const publicIndex = path.join(publicDir, "index.html");
const rootIndex = path.join(__dirname, "index.html");

function resolveClientHtmlPath() {
  if (fs.existsSync(publicIndex)) return publicIndex;
  return rootIndex;
}

const rooms = new Map();
let nextId = 1;

app.get("/health", (req, res) => {
  let totalPlayers = 0;
  for (const room of rooms.values()) {
    totalPlayers += room.players.size;
  }
  res.status(200).json({
    ok: true,
    game: "light-wars-ar",
    rooms: rooms.size,
    players: totalPlayers,
  });
});

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}
app.use(express.static(__dirname));

app.get("*", (req, res) => {
  res.sendFile(resolveClientHtmlPath());
});

const server = http.createServer(app);
const wss = new WebSocket.Server({
  server,
  maxPayload: MAX_MESSAGE_BYTES,
});

function sanitizeRoom(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 6);
}

function sanitizeName(name) {
  const clean = String(name || "")
    .trim()
    .replace(/[^\w\s-]/g, "")
    .slice(0, 18);
  return clean || "Ranger";
}

function sanitizeMode(mode) {
  if (mode === "webxr-ar") return "webxr-ar";
  if (mode === "radar") return "radar";
  return "gyro-fallback";
}

function sanitizeTeam(team) {
  if (team === "ALPHA" || team === "BRAVO") return team;
  return "FFA";
}

function sanitizeGun(gun) {
  if (gun && Object.prototype.hasOwnProperty.call(GUN_SPECS, gun)) {
    return gun;
  }
  return "rifle";
}

function broadcastToRoom(roomCode, payloadObj, excludeId = null) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const raw = JSON.stringify(payloadObj);
  for (const [peerId, entry] of room.players.entries()) {
    if (peerId !== excludeId && entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(raw);
    }
  }
}

function leaveCurrentRoom(ws) {
  const roomCode = ws.roomCode;
  const clientId = ws.clientId;
  if (!roomCode || !rooms.has(roomCode)) return;

  const room = rooms.get(roomCode);
  const leavingPlayer = room.players.get(clientId);
  room.players.delete(clientId);

  if (room.hostId === clientId) {
    const nextHost = room.players.keys().next().value || null;
    room.hostId = nextHost;
  }

  if (room.players.size === 0) {
    rooms.delete(roomCode);
  } else {
    broadcastToRoom(roomCode, {
      type: "peer_left",
      id: clientId,
      name: leavingPlayer ? leavingPlayer.name : "Ranger",
      hostId: room.hostId,
      playerCount: room.players.size,
    });
    broadcastToRoom(roomCode, {
      type: "ROOM_INFO",
      room: roomCode,
      hostId: room.hostId,
      count: room.players.size,
    });
  }

  ws.roomCode = null;
}

wss.on("connection", (ws) => {
  ws.clientId = `lw_${nextId++}_${Math.random().toString(36).slice(2, 6)}`;
  ws.roomCode = null;
  ws.playerName = "Ranger";

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "join" || msg.type === "JOIN") {
      const code = sanitizeRoom(msg.room);
      if (!code || code.length < 3) {
        ws.send(
          JSON.stringify({
            type: "error",
            message: "Room code must be 3-6 characters.",
          })
        );
        return;
      }

      if (!rooms.has(code) && rooms.size >= MAX_ROOMS) {
        ws.send(
          JSON.stringify({
            type: "error",
            message: "Server room limit reached.",
          })
        );
        return;
      }

      leaveCurrentRoom(ws);

      if (!rooms.has(code)) {
        rooms.set(code, { hostId: ws.clientId, players: new Map() });
      }
      const room = rooms.get(code);

      if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
        ws.send(
          JSON.stringify({
            type: "error",
            message: "Room is full (max 6 players).",
          })
        );
        return;
      }

      const pData =
        msg.player && typeof msg.player === "object" ? msg.player : msg;
      ws.playerName = sanitizeName(pData.name || msg.name || "Ranger");
      ws.roomCode = code;

      const playerRecord = {
        ws,
        id: ws.clientId,
        name: ws.playerName,
        team: sanitizeTeam(pData.team),
        mode: sanitizeMode(pData.mode),
        gun: sanitizeGun(pData.gun || msg.gun),
        hp: 100,
        maxHp: 100,
        shield: false,
        score: 0,
        kills: 0,
        yaw: 0,
        pitch: 0,
        color:
          typeof pData.color === "string"
            ? pData.color.slice(0, 12)
            : "#22d3ee",
        lastShotAt: 0,
      };
      room.players.set(ws.clientId, playerRecord);

      const peers = [];
      for (const [peerId, entry] of room.players.entries()) {
        if (peerId !== ws.clientId) {
          peers.push({
            id: peerId,
            name: entry.name,
            team: entry.team,
            mode: entry.mode,
            gun: entry.gun,
            hp: entry.hp,
            shield: entry.shield,
            score: entry.score,
            kills: entry.kills,
            yaw: entry.yaw,
            pitch: entry.pitch,
            color: entry.color,
          });
        }
      }

      ws.send(
        JSON.stringify({
          type: "joined",
          id: ws.clientId,
          room: code,
          hostId: room.hostId,
          playerCount: room.players.size,
          peers,
        })
      );

      broadcastToRoom(
        code,
        {
          type: "peer_joined",
          id: ws.clientId,
          name: playerRecord.name,
          team: playerRecord.team,
          mode: playerRecord.mode,
          gun: playerRecord.gun,
          hp: playerRecord.hp,
          score: playerRecord.score,
          color: playerRecord.color,
          hostId: room.hostId,
          playerCount: room.players.size,
        },
        ws.clientId
      );

      broadcastToRoom(code, {
        type: "ROOM_INFO",
        room: code,
        hostId: room.hostId,
        count: room.players.size,
      });
      return;
    }

    const room = ws.roomCode && rooms.get(ws.roomCode);
    if (!room) return;
    const self = room.players.get(ws.clientId);
    if (!self) return;

    if (msg.type === "state" || msg.type === "STATE" || msg.type === "aim") {
      const pData =
        msg.player && typeof msg.player === "object" ? msg.player : msg;
      self.yaw = Number.isFinite(Number(pData.yaw))
        ? Number(pData.yaw)
        : self.yaw;
      self.pitch = Number.isFinite(Number(pData.pitch))
        ? Number(pData.pitch)
        : self.pitch;
      self.shield = Boolean(pData.shield);
      self.mode = sanitizeMode(pData.mode || self.mode);
      self.team = sanitizeTeam(pData.team || self.team);
      if (pData.gun || msg.gun) {
        self.gun = sanitizeGun(pData.gun || msg.gun);
      }
      if (typeof pData.color === "string" && pData.color) {
        self.color = pData.color.slice(0, 12);
      }

      broadcastToRoom(
        ws.roomCode,
        {
          type: "STATE",
          room: ws.roomCode,
          player: {
            id: ws.clientId,
            name: self.name,
            team: self.team,
            mode: self.mode,
            gun: self.gun,
            hp: self.hp,
            shield: self.shield,
            score: self.score,
            kills: self.kills,
            yaw: self.yaw,
            pitch: self.pitch,
            color: self.color,
          },
        },
        ws.clientId
      );
      return;
    }

    if (msg.type === "shoot" || msg.type === "hit") {
      const gun = sanitizeGun(msg.gun || self.gun);
      self.gun = gun;
      const spec = GUN_SPECS[gun];

      const now = Date.now();
      if (now - self.lastShotAt < spec.cooldownMs) return;
      self.lastShotAt = now;

      const targetId = typeof msg.targetId === "string" ? msg.targetId : null;
      const target = targetId ? room.players.get(targetId) : null;

      broadcastToRoom(
        ws.roomCode,
        {
          type: "shot",
          shooterId: ws.clientId,
          shooterName: self.name,
          team: self.team,
          gun,
          yaw: Number(msg.yaw) || self.yaw,
          pitch: Number(msg.pitch) || self.pitch,
          targetId: target ? targetId : null,
        },
        ws.clientId
      );

      if (!target || targetId === ws.clientId) return;
      if (self.team !== "FFA" && self.team === target.team) return;

      const damage = target.shield ? spec.shieldDamage : spec.damage;
      target.hp = Math.max(0, target.hp - damage);
      let eliminated = false;

      if (target.hp === 0) {
        self.kills += 1;
        self.score += 100;
        target.hp = target.maxHp;
        target.shield = false;
        eliminated = true;
      } else {
        self.score += spec.scoreHit;
      }

      broadcastToRoom(ws.roomCode, {
        type: "hit",
        shooterId: ws.clientId,
        shooterName: self.name,
        gun,
        targetId: target.id,
        targetName: target.name,
        damage,
        hp: target.hp,
        shield: target.shield,
        score: self.score,
        kills: self.kills,
        eliminated,
      });
    }
  });

  ws.on("close", () => leaveCurrentRoom(ws));
  ws.on("error", () => leaveCurrentRoom(ws));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Light Wars AR multiplayer server listening on 0.0.0.0:${PORT}`);
});
