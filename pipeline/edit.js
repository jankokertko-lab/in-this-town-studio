// Video editing with ffmpeg: one segment per scene, then captions + music on the whole thing.
import { writeFile, copyFile, mkdir, stat, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { ffmpeg, probeDuration, log } from "./util.js";

const W = 1080;
const H = 1920;
const FPS = 30;
const GAP = 0.35; // breathing room after each line of narration

/** Ken Burns moves, cycled so neighbouring scenes feel different. */
const MOVES = [
  (N) => ({ z: `1+0.14*on/${N}`, x: "iw/2-(iw/zoom/2)", y: "ih/2-(ih/zoom/2)" }), // push in
  (N) => ({ z: `1.14-0.14*on/${N}`, x: "iw/2-(iw/zoom/2)", y: "ih/2-(ih/zoom/2)" }), // pull out
  (N) => ({ z: "1.12", x: "iw/2-(iw/zoom/2)", y: `(ih-ih/zoom)*on/${N}` }), // tilt down
  (N) => ({ z: "1.12", x: `(iw-iw/zoom)*(1-on/${N})`, y: "ih/2-(ih/zoom/2)" }), // pan left
  (N) => ({ z: `1.04+0.10*on/${N}`, x: "iw/2-(iw/zoom/2)", y: `(ih-ih/zoom)*(1-on/${N})` }), // rise + push
];

const ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-r", String(FPS), "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2"];

export function sceneLength(audioSeconds) {
  return audioSeconds + GAP;
}

/** Still picture + narration → segment with slow camera motion. */
export async function stillSegment({ image, audio, index, out }) {
  const D = sceneLength(await probeDuration(audio));
  const N = Math.ceil(D * FPS);
  const m = MOVES[index % MOVES.length](N);
  const vf =
    `[0:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},` +
    `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${N}:s=${W}x${H}:fps=${FPS},format=yuv420p[v];` +
    `[1:a]apad,atrim=0:${D.toFixed(3)},asetpts=PTS-STARTPTS[a]`;
  await ffmpeg(["-i", image, "-i", audio, "-filter_complex", vf, "-map", "[v]", "-map", "[a]", "-t", D.toFixed(3), ...ENC, out]);
  return D;
}

/** AI clip + narration → segment. Short clips are slowed (max 40%) then hold their last frame. */
export async function clipSegment({ clip, audio, out }) {
  const D = sceneLength(await probeDuration(audio));
  const clipDur = await probeDuration(clip);
  const speed = Math.min(1, Math.max(0.6, clipDur / D));
  const vf =
    `[0:v]setpts=PTS/${speed.toFixed(4)},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},` +
    `tpad=stop_mode=clone:stop_duration=${D.toFixed(3)},trim=duration=${D.toFixed(3)},setpts=PTS-STARTPTS,format=yuv420p[v];` +
    `[1:a]apad,atrim=0:${D.toFixed(3)},asetpts=PTS-STARTPTS[a]`;
  await ffmpeg(["-i", clip, "-i", audio, "-filter_complex", vf, "-map", "[v]", "-map", "[a]", "-t", D.toFixed(3), ...ENC, out]);
  return D;
}

// ---------- captions ----------

function assTime(t) {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

const assText = (s) => s.replace(/\\/g, "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

/** Split narration into 2–4 word bites timed by character length (TikTok-style captions). */
function captionChunks(text) {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks = [];
  let cur = [];
  for (const w of words) {
    cur.push(w);
    const len = cur.join(" ").length;
    if (cur.length >= 4 || len > 20 || /[.!?…,;:]$/.test(w)) {
      chunks.push(cur.join(" "));
      cur = [];
    }
  }
  if (cur.length) chunks.push(cur.join(" "));
  return chunks;
}

export function buildCaptions(scenes, fontName) {
  const lines = [];
  let t0 = 0;
  for (const s of scenes) {
    const speech = s.duration - GAP;
    const chunks = captionChunks(s.narration);
    const total = chunks.reduce((n, c) => n + c.length + 2, 0);
    let t = t0;
    for (const c of chunks) {
      const d = (speech * (c.length + 2)) / total;
      const pop = "{\\fscx88\\fscy88\\t(0,90,\\fscx100\\fscy100)}";
      lines.push(`Dialogue: 0,${assTime(t)},${assTime(t + d)},Cap,,0,0,0,,${pop}${assText(c)}`);
      t += d;
    }
    t0 += s.duration;
  }
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${fontName},84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,1,0,1,7,3,2,90,90,620,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join("\n")}
`;
}

function defaultFont() {
  if (process.env.CAPTION_FONT_FILE) return { file: process.env.CAPTION_FONT_FILE, name: process.env.CAPTION_FONT_NAME || "DejaVu Sans" };
  if (process.platform === "win32") return { file: "C:\\Windows\\Fonts\\arialbd.ttf", name: "Arial" };
  return { file: "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", name: "DejaVu Sans" };
}

async function pickMusic(root) {
  const dir = path.join(root, "assets", "music");
  if (!existsSync(dir)) return null;
  const files = (await readdir(dir)).filter((f) => /\.(mp3|m4a|wav|ogg)$/i.test(f));
  if (!files.length) return null;
  return path.join(dir, files[Math.floor(Math.random() * files.length)]);
}

/** Join all segments, burn in captions, mix quiet background music, keep under Gmail's size limit. */
export async function finalCut({ workdir, root, segments, scenes, out }) {
  const list = segments.map((f) => `file '${path.basename(f)}'`).join("\n");
  await writeFile(path.join(workdir, "segments.txt"), list);

  const font = defaultFont();
  const fontsDir = path.join(workdir, "fonts");
  await mkdir(fontsDir, { recursive: true });
  let captions = existsSync(font.file);
  if (captions) await copyFile(font.file, path.join(fontsDir, path.basename(font.file)));
  else log(`Caption font not found (${font.file}) — video will have no captions.`);
  await writeFile(path.join(workdir, "captions.ass"), buildCaptions(scenes, font.name));

  const total = scenes.reduce((n, s) => n + s.duration, 0);
  const music = await pickMusic(root);
  const vChain = captions ? "[0:v]subtitles=captions.ass:fontsdir=fonts[v]" : "[0:v]null[v]";

  const encode = async (maxrate) => {
    const args = ["-f", "concat", "-safe", "0", "-i", "segments.txt"];
    let fc = vChain;
    if (music) {
      args.push("-stream_loop", "-1", "-i", music);
      const fadeAt = Math.max(0, total - 2.5).toFixed(2);
      fc += `;[1:a]volume=${process.env.MUSIC_VOLUME || "0.10"},afade=t=in:d=1.5,afade=t=out:st=${fadeAt}:d=2.5[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`;
    } else {
      fc += ";[0:a]anull[a]";
    }
    args.push(
      "-filter_complex", fc, "-map", "[v]", "-map", "[a]", "-t", total.toFixed(3),
      "-c:v", "libx264", "-preset", "medium", "-crf", "22", "-maxrate", `${maxrate}k`, "-bufsize", `${maxrate * 2}k`,
      "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", path.basename(out),
    );
    await ffmpeg(args, { cwd: workdir });
    return (await stat(out)).size;
  };

  // Gmail attachments max out at 25 MB; aim for ~22 MB.
  const budgetKbps = Math.floor((22 * 8 * 1024) / total) - 140;
  let size = await encode(Math.max(800, Math.min(5000, budgetKbps)));
  if (size > 23.5 * 1024 * 1024) {
    log(`First encode was ${(size / 1048576).toFixed(1)} MB, squeezing…`);
    size = await encode(Math.max(500, Math.floor(budgetKbps * 0.7)));
  }
  return { size, duration: total, music: music ? path.basename(music) : null };
}
