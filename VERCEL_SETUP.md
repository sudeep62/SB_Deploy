# Deploy SkillBridge on Vercel

This repository contains both a static HTML frontend and an Express/MongoDB API
with Socket.IO. The simplest reliable deployment is to host the frontend on
Vercel and run the existing API on a long-running Node.js host such as Render.
Vercel can serve WebSockets, but moving this app's Socket.IO server into Vercel
Functions requires additional routing and client transport changes.

## 1. Get the API running

The repository already has a Render service definition in `render.yaml`. Create
or check the API service first:

1. In Render, create a **Web Service** from this repository and use the
   repository root as its root directory.
2. Set the build command to `npm ci` and the start command to `npm start`.
3. Configure these production environment variables in the service:
   - `NODE_ENV=production`
   - `MONGO_URI` — a reachable MongoDB connection string
   - `JWT_SECRET` — a long, random secret
   - `FRONTEND_ORIGINS` — the exact Vercel site origin:
     `https://sb-deploy-sccx-1yk9yt6qh-skill-bridge-frontend.vercel.app` (no
     trailing slash). Add any custom domain origins as comma-separated values.
   - `SMTP_USER` and `SMTP_PASS` if password-reset email is needed
   - `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` if payments are needed
4. Wait for the service to start, then open
   `https://YOUR-API.onrender.com/health`. Continue only when it returns HTTP
   200 and `{"status":"ok"}`. The currently configured
   `skill-bridge-api.onrender.com` URL returned 404 during setup; use the actual
   service URL from the hosting dashboard, not that unverified address.

If you change `FRONTEND_ORIGINS` in Render, keep the value in `render.yaml`
consistent too if that file is used to manage the service configuration.

## 2. Point the frontend at the API

In [`js/config.js`](./js/config.js), set `apiBaseUrl` to the API's public origin:

```js
apiBaseUrl: "https://YOUR-API.onrender.com",
```

Do not add a trailing slash. Both API requests and Socket.IO connections use
this setting. Commit and push this change before importing or redeploying the
Vercel project.

## 3. Import the frontend into Vercel

1. In the Vercel dashboard, choose **Add New → Project**, import this Git
   repository, and select the branch to deploy.
2. Set **Root Directory** to the repository root.
3. In **Build and Output Settings**, override framework detection:
   - **Framework Preset:** Other
   - **Build Command:** leave empty
   - **Output Directory:** `.`
   - **Install Command:** leave empty
4. Deploy. The project is plain HTML/CSS/JavaScript; it has no frontend build
   step. Do not configure the full repository as a Vercel Express deployment
   unless the API and Socket.IO server are deliberately migrated to Functions.
5. Once Vercel assigns the production domain, add that exact origin to
   `FRONTEND_ORIGINS` in the API service, then redeploy the API if required.
   Update `js/config.js` and redeploy the frontend if the API URL changes.
   The origin currently supplied for this project is
   `https://sb-deploy-sccx-1yk9yt6qh-skill-bridge-frontend.vercel.app`; if this
   is a deployment-specific preview URL, use the stable production domain
   instead or update the API's allowed origins for each preview you test.

## 4. Verify the deployment

- Open the Vercel production URL and confirm the homepage and its linked HTML
  pages load.
- Confirm `https://YOUR-API.onrender.com/health` returns HTTP 200 with status
  `ok`.
- Test sign-up/login, profile loading, and chat/video-call connections. Browser
  developer tools should show successful API requests and a connected Socket.IO
  client. Test payment and password-reset email only after their provider
  credentials are configured.
- If API requests fail with a CORS error, make sure `FRONTEND_ORIGINS` contains
  the exact Vercel origin (scheme and hostname, no path or trailing slash).
  Preview deployment domains are different origins; add a preview origin when
  you need to test one.

## Keep credentials out of Git

Do not commit `.env` or put secrets in frontend JavaScript. The repository
ignores `.env`; set API secrets in the backend host's environment settings.
Only the public API origin belongs in `js/config.js`.
