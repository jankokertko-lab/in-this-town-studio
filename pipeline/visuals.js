// Pictures and animated clips through the Higgsfield API, plus free placeholder frames for test runs.
import { ffmpeg, download, sleep, log } from "./util.js";

const HF_BASE = process.env.HF_BASE_URL || "https://api.higgsfield.ai";
// Change the models from GitHub → Settings → Variables without touching code.
export const IMAGE_MODEL = process.env.HF_IMAGE_MODEL || "alibaba/qwen-image-3/edit";
export const VIDEO_MODEL = process.env.HF_VIDEO_MODEL || "wan/v2.6/image-to-video";

export const STYLE = [
  "Flat 2D vector cartoon illustration for an animated short.",
  "Cute rounded characters with big round eyes, small noses, rosy blush cheeks, simple clean shapes, soft gradients and gentle shading.",
  "Warm cozy colour palette: peach, lavender, deep purple night sky, warm window light.",
  "Storybook feel, clean background, no outlines clutter.",
  "Vertical 9:16 frame. No text, no letters, no captions, no watermark, no logos.",
].join(" ");

export const hasHiggsfield = () => Boolean(process.env.HF_API_KEY_ID && process.env.HF_API_KEY_SECRET) || Boolean(process.env.HF_KEY);

function hfAuth() {
  const key = process.env.HF_KEY || `${process.env.HF_API_KEY_ID}:${process.env.HF_API_KEY_SECRET}`;
  return `Key ${key}`;
}

async function hfRequest(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: hfAuth(), "Content-Type": "application/json", Accept: "application/json", ...init.headers },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(`Higgsfield ${res.status}: ${text.slice(0, 400)}`);
    if (res.status === 401 || res.status === 402 || res.status === 403) err.fatal = true;
    throw err;
  }
  return body;
}

/** Submit a job to a model endpoint and wait until it finishes. */
async function hfRun(model, args, { timeoutMs = 15 * 60_000 } = {}) {
  const sub = await hfRequest(`${HF_BASE}/${model}`, { method: "POST", body: JSON.stringify(args) });
  const statusUrl = sub.status_url || (sub.request_id && `${HF_BASE}/requests/${sub.request_id}/status`);
  if (!statusUrl) throw new Error(`Higgsfield gave no status URL: ${JSON.stringify(sub).slice(0, 300)}`);
  const started = Date.now();
  let wait = 4000;
  while (Date.now() - started < timeoutMs) {
    await sleep(wait);
    wait = Math.min(wait * 1.3, 15000);
    const st = await hfRequest(statusUrl).catch((e) => ({ status: "poll_error", error: e.message }));
    const status = String(st.status || "").toLowerCase();
    if (status === "completed") return st;
    if (["failed", "nsfw", "cancelled", "canceled", "error"].includes(status)) {
      throw new Error(`Higgsfield job ${status}: ${JSON.stringify(st).slice(0, 300)}`);
    }
  }
  throw new Error(`Higgsfield job timed out after ${Math.round(timeoutMs / 60000)} min`);
}

const firstUrl = (result, key) => result?.[key]?.url || result?.[key + "s"]?.[0]?.url || result?.images?.[0]?.url || result?.video?.url;

/**
 * Draw one scene. `refs` are public image URLs: [style reference, main-character reference].
 * Returns { file, url } — the url is reused as a reference for later scenes and for the video step.
 */
export async function drawScene({ scene, script, refs, out }) {
  const refNote = [
    refs[0] ? "Reference image 1 shows the ART STYLE to copy exactly (colours, shapes, faces, shading). Do not copy its room or layout; draw a NEW scene." : "",
    refs[1] ? "Reference image 2 shows the main characters — keep their faces, hair and clothes identical." : "",
  ].join(" ");
  const prompt = `${STYLE} ${refNote}\nTown: ${script.setting}\nCharacters: ${script.character_bible}\nScene: ${scene.image_prompt}`;

  refs = refs.filter(Boolean);
  let model = IMAGE_MODEL;
  let args;
  if (model.includes("qwen-image-3/edit") && refs.length) {
    args = { image_urls: refs.slice(0, 3), prompt, aspect_ratio: "9:16", resolution: "2k", negative_prompt: "text, letters, watermark, realistic photo, 3d render, blurry, deformed hands" };
  } else {
    // No reference picture available (or another model chosen): plain text-to-image.
    if (model.includes("qwen-image-3/edit")) model = "alibaba/qwen-image-3/text-to-image";
    args = { prompt, aspect_ratio: "9:16", ...(refs.length ? { image_urls: refs } : {}) };
  }
  const result = await hfRun(model, args);
  const url = firstUrl(result, "image");
  if (!url) throw new Error(`No image URL in result: ${JSON.stringify(result).slice(0, 300)}`);
  await download(url, out);
  return { file: out, url };
}

/** Animate a still into a short clip. */
export async function animateScene({ imageUrl, scene, seconds, out }) {
  let args;
  if (VIDEO_MODEL.startsWith("wan/")) {
    args = {
      image_url: imageUrl,
      prompt: `${scene.motion_prompt} Keep the flat 2D cartoon style, smooth gentle animation, stable characters.`,
      duration: seconds > 6.5 ? 10 : 5,
      resolution: process.env.HF_VIDEO_RESOLUTION || "720p",
      negative_prompt: "text, subtitles, morphing faces, flicker, realistic, 3d",
    };
  } else {
    args = { image_url: imageUrl, prompt: scene.motion_prompt, duration: seconds > 6.5 ? 10 : 5 };
  }
  const result = await hfRun(VIDEO_MODEL, args, { timeoutMs: 25 * 60_000 });
  const url = firstUrl(result, "video");
  if (!url) throw new Error(`No video URL in result: ${JSON.stringify(result).slice(0, 300)}`);
  await download(url, out);
  return { file: out, url };
}

/** Free placeholder picture for test runs (no AI). */
export async function placeholderFrame({ index, out }) {
  const palettes = [
    ["0x2d2468", "0xff8a7a"],
    ["0x1b1640", "0xffc46b"],
    ["0x3a2f7a", "0x7ad0ff"],
    ["0x251d58", "0xff6fb5"],
  ];
  const [c0, c1] = palettes[index % palettes.length];
  try {
    await ffmpeg(["-f", "lavfi", "-i", `gradients=s=1080x1920:c0=${c0}:c1=${c1}:x0=0:y0=0:x1=1080:y1=1920:seed=${index}`, "-frames:v", "1", out]);
  } catch {
    await ffmpeg(["-f", "lavfi", "-i", `color=c=${c0}:s=1080x1920`, "-frames:v", "1", out]);
  }
  return { file: out, url: null };
}

export function styleReferenceUrl() {
  if (process.env.STYLE_REFERENCE_URL) return process.env.STYLE_REFERENCE_URL;
  const repo = process.env.GITHUB_REPOSITORY;
  const sha = process.env.GITHUB_SHA;
  if (repo && sha) return `https://raw.githubusercontent.com/${repo}/${sha}/assets/style-reference.png`;
  log("No public style reference URL (set STYLE_REFERENCE_URL) — drawing from the text style only.");
  return null;
}
