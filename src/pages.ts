import { escapeHtml } from "./utils";

const STYLES = `
:root {
  color-scheme: dark;
  --bg: #080b10;
  --panel: #0f141c;
  --panel-2: #131a24;
  --border: #222c3a;
  --text: #e8eef7;
  --muted: #8b9bb0;
  --accent: #b6f05a;
  --accent-ink: #101706;
  --danger: #ff6b6b;
}
* { box-sizing: border-box; }
html, body { min-height: 100%; }
body {
  margin: 0;
  display: grid;
  place-items: center;
  padding: 28px 18px;
  background:
    radial-gradient(900px 500px at 15% -10%, rgba(182, 240, 90, .10), transparent 60%),
    radial-gradient(700px 420px at 110% 10%, rgba(90, 160, 255, .10), transparent 60%),
    var(--bg);
  color: var(--text);
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.5;
}
.card {
  width: min(460px, 100%);
  background: linear-gradient(180deg, rgba(19, 26, 36, .95), rgba(13, 18, 25, .95));
  border: 1px solid var(--border);
  border-radius: 20px;
  padding: 30px;
  box-shadow: 0 24px 80px rgba(0, 0, 0, .45);
}
.brand { display: flex; align-items: center; gap: 11px; margin-bottom: 26px; }
.mark {
  width: 38px; height: 38px; border-radius: 11px;
  display: grid; place-items: center;
  background: var(--accent); color: var(--accent-ink);
  font-weight: 800; font-size: 15px; letter-spacing: -.03em;
}
.brand-name { font-weight: 700; letter-spacing: -.02em; }
.brand-name span { color: var(--muted); font-weight: 500; }
.code {
  font-size: 13px; font-weight: 700; letter-spacing: .16em;
  color: var(--accent); text-transform: uppercase; margin-bottom: 10px;
}
h1 { margin: 0 0 10px; font-size: 25px; line-height: 1.2; letter-spacing: -.03em; }
p { margin: 0 0 22px; color: var(--muted); font-size: 15px; }
label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 8px; }
input[type="password"] {
  width: 100%; padding: 13px 14px;
  border-radius: 11px; border: 1px solid var(--border);
  background: #0a0f15; color: var(--text); font-size: 16px;
  outline: none; transition: border-color .15s, box-shadow .15s;
}
input[type="password"]:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(182, 240, 90, .14); }
button {
  width: 100%; margin-top: 14px; padding: 13px 16px;
  border: 0; border-radius: 11px; cursor: pointer;
  background: var(--accent); color: var(--accent-ink);
  font-size: 15px; font-weight: 700;
}
button:hover { filter: brightness(1.06); }
.alert {
  margin: 0 0 16px; padding: 11px 13px;
  border: 1px solid rgba(255, 107, 107, .35);
  background: rgba(255, 107, 107, .08);
  color: #ffb3b3; border-radius: 10px; font-size: 14px;
}
.hint { margin-top: 18px; font-size: 12px; color: #617086; }
.footer { margin-top: 26px; font-size: 12px; color: #5c6a7d; display: flex; justify-content: space-between; gap: 12px; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
@media (max-width: 420px) { .card { padding: 24px 20px; } h1 { font-size: 22px; } }
`;

function shell(title: string, body: string, noindex = true): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${noindex ? '<meta name="robots" content="noindex,nofollow">' : ""}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${STYLES}</style>
</head>
<body>
<main class="card">
  <div class="brand">
    <div class="mark">R3</div>
    <div class="brand-name">R3 <span>Links</span></div>
  </div>
  ${body}
</main>
</body>
</html>`;
}

export function errorPage(status: number, title: string, message: string): string {
  return shell(
    `${status} — ${title}`,
    `<div class="code">${status}</div>
     <h1>${escapeHtml(title)}</h1>
     <p>${escapeHtml(message)}</p>
     <div class="footer"><span>R3 Links</span><span>сократитель ссылок</span></div>`,
  );
}

export function passwordPage(slug: string, actionPath: string, error?: string): string {
  return shell(
    "Ссылка защищена — R3 Links",
    `<div class="code">Приватная ссылка</div>
     <h1>Ссылка защищена</h1>
     <p>Введите пароль, чтобы перейти по ссылке <strong>/${escapeHtml(slug)}</strong>.</p>
     ${error ? `<div class="alert">${escapeHtml(error)}</div>` : ""}
     <form method="post" action="${escapeHtml(actionPath)}">
       <label for="password">Пароль</label>
       <input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
       <button type="submit">Открыть ссылку</button>
     </form>
     <div class="hint">Доступ откроется на один час на этом устройстве.</div>
     <div class="footer"><span>R3 Links</span><span>защищённая ссылка</span></div>`,
  );
}

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="16" fill="#b6f05a"/>
<text x="32" y="42" text-anchor="middle" font-family="ui-sans-serif, Arial, sans-serif" font-size="28" font-weight="800" fill="#101706">R3</text>
</svg>`;
