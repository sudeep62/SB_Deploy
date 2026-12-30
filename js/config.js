window.APP_CONFIG = Object.freeze({
  apiBaseUrl: "https://sb-deploy-sccx-1yk9yt6qh-skill-bridge-frontend.vercel.app/",
});

const apiOrigin = new URL(
  window.APP_CONFIG.apiBaseUrl || window.location.origin,
).origin;

window.apiFetch = (path, options) =>
  window.fetch(new URL(path, `${apiOrigin}/`), options);

window.createAppSocket = (options) => {
  if (typeof window.io !== "function") {
    throw new Error("The Socket.IO client has not been loaded.");
  }

  return window.io(apiOrigin, options);
};
