// Sends the finished video (or the error) to your Gmail through Gmail's SMTP with an App Password.
import nodemailer from "nodemailer";
import { log } from "./util.js";

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

function runUrl() {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_REPOSITORY && GITHUB_RUN_ID ? `${GITHUB_SERVER_URL || "https://github.com"}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : null;
}

function transport() {
  const user = process.env.GMAIL_ADDRESS;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  return {
    user,
    to: process.env.MAIL_TO || user,
    t: nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass: pass.replace(/\s+/g, "") } }),
  };
}

export async function sendVideo({ script, file, size, duration, notes }) {
  const m = transport();
  if (!m) {
    log("GMAIL_ADDRESS / GMAIL_APP_PASSWORD not set — skipping email.");
    return false;
  }
  const link = runUrl();
  const attach = size < 24 * 1024 * 1024;
  const narration = script.scenes.map((s, i) => `<p><b>${i + 1}.</b> ${esc(s.narration)}</p>`).join("");
  const caption = `${script.title} #inthistown #story #animation #storytime`;
  const html = `
    <div style="font-family:system-ui,sans-serif;max-width:560px">
      <h2 style="margin:0 0 4px">🎬 ${esc(script.title)}</h2>
      <p style="color:#666;margin:0 0 16px">${duration.toFixed(0)} s · ${(size / 1048576).toFixed(1)} MB · ${script.scenes.length} scenes</p>
      ${attach ? "<p>Your video is attached — save it and post it! 📲</p>" : `<p>The video was too big to attach. Download it here (log in to GitHub): <a href="${link}">${link}</a></p>`}
      <p><b>Ready-to-paste caption:</b><br>${esc(caption)}</p>
      ${notes.length ? `<p style="color:#a15c00"><b>Notes:</b><br>${notes.map(esc).join("<br>")}</p>` : ""}
      <details><summary>Narration script</summary>${narration}</details>
      ${link ? `<p style="color:#999;font-size:12px">Run: <a href="${link}">${link}</a></p>` : ""}
    </div>`;
  await m.t.sendMail({
    from: `"In This Town Studio" <${m.user}>`,
    to: m.to,
    subject: `🎬 Your video: ${script.title}`,
    html,
    attachments: attach ? [{ filename: file.split(/[\\/]/).pop(), path: file, contentType: "video/mp4" }] : [],
  });
  log(`Emailed the video to ${m.to.replace(/(.).*@/, "$1***@")}`);
  return true;
}

export async function sendFailure({ title, error }) {
  const m = transport();
  if (!m) return false;
  const link = runUrl();
  await m.t.sendMail({
    from: `"In This Town Studio" <${m.user}>`,
    to: m.to,
    subject: `⚠️ Video failed: ${title || "your story"}`,
    html: `<div style="font-family:system-ui,sans-serif">
      <p>Sorry — the video for <b>${esc(title || "your story")}</b> could not be made.</p>
      <pre style="white-space:pre-wrap;background:#f4f4f4;padding:10px;border-radius:8px">${esc(String(error).slice(0, 3000))}</pre>
      ${link ? `<p>Full log: <a href="${link}">${link}</a></p>` : ""}
      <p>Tip: try again in 🧪 Test mode to check the setup, or check your API credits.</p></div>`,
  });
  return true;
}
