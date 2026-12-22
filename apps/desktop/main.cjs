const { app, BrowserWindow, dialog, nativeTheme, protocol, session, shell } = require("electron");
const { readFile, readdir } = require("node:fs/promises");
const path = require("node:path");

const root = path.join(__dirname, "../web/dist");
const origin = "verakis://workspace";
const types = { ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const trustedLinks = new Set([
  "calendar.google.com", "meet.google.com", "mail.google.com", "teams.microsoft.com",
]);

protocol.registerSchemesAsPrivileged([{
  scheme: "verakis",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

// Serve only the built entry and manifest of static assets. Routes resolve to React.
async function registerWorkspace() {
  const assets = new Map();
  for (const name of await readdir(path.join(root, "assets"))) {
    const type = types[path.extname(name)];
    if (typeof type === "string") assets.set("/assets/" + name, { name, type });
  }
  const html = await readFile(path.join(root, "index.html"));
  const csp = [
    "default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
    "connect-src http://127.0.0.1:4000", "frame-src 'none'", "frame-ancestors 'none'",
    "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  ].join("; ");
  protocol.handle("verakis", async request => {
    const url = new URL(request.url);
    if (url.host !== "workspace" || request.method !== "GET") return new Response(null, { status: 403 });
    const asset = assets.get(url.pathname);
    if (!asset && url.pathname.startsWith("/assets/")) return new Response(null, { status: 404 });
    return new Response(asset ? await readFile(path.join(root, "assets", asset.name)) : html, {
      headers: {
        "Content-Type": asset?.type ?? "text/html; charset=utf-8",
        "Content-Security-Policy": csp,
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}

let window;
const bindVoice = require('./voice.cjs')(()=>window);
function openWorkspace() {
  window = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 640, show: false,
    icon: path.join(__dirname, "verakis.png"),
    title: "Verakis", backgroundColor: "#f5f8fc", autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname,'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, webviewTag: false, spellcheck: false,
    },
  });
  bindVoice(window);
  window.setMenu(null);
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin + "/")) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    const dest = new URL(url);
    if (dest.protocol === "https:" && (trustedLinks.has(dest.host) || (dest.host === 'accounts.google.com' && dest.pathname === '/o/oauth2/v2/auth')) && !dest.username && !dest.password) {
      void shell.openExternal(dest.href);
    }
    return { action: "deny" };
  });
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => { window = null; });
  return window.loadURL(origin + "/");
}

function startupError(error) {
  dialog.showErrorBox("Verakis could not start", "Rebuild the workspace with pnpm desktop:build.\n" + error.message);
  app.quit();
}

app.setName("Verakis");
app.setAppUserModelId("io.verakis.desktop");
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    nativeTheme.themeSource = "light";
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.on("will-download", event => event.preventDefault());
    await registerWorkspace();
    await openWorkspace();
    app.on("activate", () => { if (!window) void openWorkspace().catch(startupError); });
  }).catch(startupError);
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
