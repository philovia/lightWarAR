# Light Wars AR — Railway Multiplayer Project

Ready-to-deploy Node.js (`express` + `ws`) multiplayer server and mobile-friendly HTML5 AR client matching your `GatewayV2` layout.

## Structure
- `package.json` — Node >=18 dependencies (`express`, `ws`) and `npm start`
- `server.js` — `/health`, static `public/index.html`, room host handover, 6-player rooms, `STATE` & `shoot`/`hit` relay
- `railway.json` — Nixpacks build + `/health` healthcheck
- `public/index.html` — Android WebXR detection + iPhone camera/gyro/touch fallback, **RELOAD** left / **FIRE** right controls

## Deploy to Railway
1. Push this `light-wars-ar/` folder to GitHub (or deploy it as a separate service in your Railway project).
2. Verify `GET /health` returns `200`.
3. Open `https://<your-service>.up.railway.app` on mobile devices (HTTPS is required for camera & gyro permissions).
