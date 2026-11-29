# Navis Logistics

Navis Logistics is an administrator-managed shipment tracking application. Shipment records, milestone checkpoints, status changes, and delivery confirmations are entered manually by an authenticated administrator; the public tracking page displays those recorded updates and does not claim to provide live GPS tracking.

## Requirements

- Node.js 18 or newer
- MongoDB (local or hosted)

## Setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Configure `MONGO_URI`, `SESSION_SECRET`, `ADMIN_EMAIL`, and either `ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH` in `.env`. Use your own credentials and a long, unique session secret. Keep `.env` private; it is excluded from Git.
4. Start the server with `npm start` or `npm run dev`.
5. Open `http://localhost:3000` for shipment tracking or `http://localhost:3000/admin` for the operations console.

The first successful MongoDB connection safely seeds a demonstration shipment (`NVS-904210-PRO`). It seeds an administrator only when `ADMIN_EMAIL` and `ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH` are configured. A fixed default administrator password is intentionally not embedded in source code. To configure a production administrator password, set `ADMIN_PASSWORD_HASH` to a bcrypt hash generated with bcryptjs. Do not use the example credentials or a placeholder secret in a deployed environment.

## Vercel deployment

1. Put the four supplied photos in `public/images/` as `air-freight.jpg`, `ocean-containers.jpg`, `warehouse-customs.jpg`, and `dispatch-control.jpg`. Missing images are hidden gracefully while their designed color/gradient backgrounds remain.
2. Test locally with `npm start` and open `http://localhost:3000`.
3. Push the reviewed project to the `navislogistics` GitHub repository and import it into Vercel.
4. In **Vercel Project Settings → Environment Variables**, set `NODE_ENV=production`, `MONGO_URI`, `SESSION_SECRET`, `JWT_EXPIRES_IN=7d`, and the administrator variables `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` (or `ADMIN_PASSWORD`). Add `APP_ORIGIN` only if a separate browser origin needs CORS access.
5. Deploy from Vercel. `vercel.json` routes requests to the Express handler and includes the `public/` assets in the serverless function. The MongoDB connection promise is reused on warm function instances; each API request awaits connection and idempotent seed completion before it reaches database-backed handlers.

## Operations

Administrators can create and edit shipment records, add manually verified checkpoints with optional map coordinates, set each checkpoint's status and timestamp, confirm delivery, and delete records. The public tracking page displays sender and recipient names and addresses, shipment routing, service, status, delivery estimate/confirmation, manually recorded map positions, and checkpoint history. A tracking ID is a bearer credential: anyone who has it can view those shipment details and send messages in that shipment's support conversation. Share tracking IDs only with authorized recipients. Map positions and the red route progress are based on coordinates entered by operations; they are not live GPS.

Clients can message support from the shipment tracking page. Administrators can read and reply in the operations console's **Support inbox**, where threads are grouped by tracking ID. Messages refresh periodically while the respective conversation is open.
