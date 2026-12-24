// Story → script → voice → pictures → (animation) → edit → Gmail.
// Inputs come from environment variables (set by the GitHub workflow) or command-line flags for local runs:
//   node pipeline/make-video.js --test --story-file my-story.txt
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { log, pool, retry, slugify, probeDuration } from "./util.js";
import { writeScript, simpleScript } from "./script.js";
import { pickVoice, speak } from "./voice.js";
import { drawScene, animateScene, placeholderFrame, hasHiggsfield, styleReferenceUrl } from "./visuals.js";
import { stillSegment, clipSegment, finalCut } from "./edit.js";
import { sendVideo, sendFailure } from "./mail.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readInputs() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    story: process.env.STORY || "",
    storyFile: flag("story-file"),
    title: (process.env.TITLE || flag("title") || "").trim(),
    mode: argv.includes("--test") ? "test" : process.env.MODE || flag("mode") || "animated",
    voice: process.env.VOICE || flag("voice") || "auto",
    language: process.env.LANGUAGE || flag("language") || "auto",
    polish: (process.env.POLISH ?? "true") !== "false",
  };
}

async function main() {
  const input = readInputs();
  if (input.storyFile) input.story = await readFile(input.storyFile, "utf8");
  input.story = input.story.trim();
  if (!input.story) throw new Error("No story given (set STORY or pass --story-file).");

  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const workdir = path.join(ROOT, "out", `${stamp}-${slugify(input.title || input.story.slice(0, 40))}`);
  await mkdir(workdir, { recursive: true });
  const notes = [];
  log(`Mode: ${input.mode} · work folder: ${path.relative(ROOT, workdir)}`);

  // 1. Script
  const script = input.mode === "test" ? simpleScript(input) : await retry(() => writeScript(input), { label: "Script", tries: 2 });
  if (input.title) script.title = input.title;
  await writeFile(path.join(workdir, "script.json"), JSON.stringify(script, null, 2));
  log(`Script: "${script.title}" — ${script.scenes.length} scenes, language ${script.language}`);

  // 2. Narration
  let voice = await pickVoice(input.mode === "test" ? "free" : input.voice);
  if (input.voice.startsWith("eleven:") && voice.provider !== "elevenlabs") notes.push("ELEVENLABS_API_KEY is not set, so the free voice was used.");
  const narrate = () =>
    pool(script.scenes, 2, (s, i) =>
      speak({
        voice,
        text: s.narration,
        prevText: script.scenes[i - 1]?.narration,
        nextText: script.scenes[i + 1]?.narration,
        language: script.language,
        out: path.join(workdir, `voice-${String(i).padStart(2, "0")}.mp3`),
      }),
    );
  log(`Recording narration (${voice.provider})…`);
  try {
    await narrate();
  } catch (e) {
    if (voice.provider !== "elevenlabs") throw e;
    notes.push(`ElevenLabs failed (${e.message.slice(0, 120)}), so the free voice was used.`);
    voice = await pickVoice("free");
    log(`Re-recording with ${voice.provider}…`);
    await narrate();
  }
  const audio = script.scenes.map((_, i) => path.join(workdir, `voice-${String(i).padStart(2, "0")}.mp3`));

  // 3. Pictures
  const useAI = input.mode !== "test" && hasHiggsfield();
  if (input.mode !== "test" && !useAI) notes.push("Higgsfield keys are not set, so placeholder pictures were used.");
  const imgPath = (i) => path.join(workdir, `scene-${String(i).padStart(2, "0")}.png`);
  const images = new Array(script.scenes.length);
  const draw = async (i, refs) => {
    try {
      return await retry(() => drawScene({ scene: script.scenes[i], script, refs, out: imgPath(i) }), { label: `Picture ${i + 1}`, tries: 2 });
    } catch (e) {
      notes.push(`Scene ${i + 1}: picture failed (${e.message.slice(0, 120)}) — placeholder used.`);
      return placeholderFrame({ index: i, out: imgPath(i) });
    }
  };
  if (useAI) {
    const styleRef = styleReferenceUrl();
    log("Drawing scene 1 (sets the look for the rest)…");
    images[0] = await draw(0, [styleRef]);
    const rest = script.scenes.map((_, i) => i).slice(1);
    log(`Drawing ${rest.length} more scenes…`);
    await pool(rest, 3, async (i) => {
      images[i] = await draw(i, [styleRef, images[0].url]);
      log(`  picture ${i + 1}/${script.scenes.length} ready`);
    });
  } else {
    await pool(script.scenes, 4, async (_, i) => (images[i] = await placeholderFrame({ index: i, out: imgPath(i) })));
  }

  // 4. Animation (optional)
  const clips = new Array(script.scenes.length).fill(null);
  if (useAI && input.mode === "animated") {
    log("Animating scenes with Higgsfield (this is the slow part)…");
    await pool(script.scenes, Number(process.env.HF_PARALLEL || 3), async (scene, i) => {
      if (!images[i].url) return;
      try {
        const seconds = (await probeDuration(audio[i])) + 0.35;
        clips[i] = (
          await retry(() => animateScene({ imageUrl: images[i].url, scene, seconds, out: path.join(workdir, `clip-${String(i).padStart(2, "0")}.mp4`) }), {
            label: `Clip ${i + 1}`,
            tries: 2,
          })
        ).file;
        log(`  clip ${i + 1}/${script.scenes.length} ready`);
      } catch (e) {
        notes.push(`Scene ${i + 1}: animation failed (${e.message.slice(0, 120)}) — used pan & zoom instead.`);
      }
    });
  }

  // 5. Edit
  log("Editing…");
  const segments = script.scenes.map((_, i) => path.join(workdir, `seg-${String(i).padStart(2, "0")}.mp4`));
  await pool(script.scenes, 2, async (scene, i) => {
    scene.duration = clips[i]
      ? await clipSegment({ clip: clips[i], audio: audio[i], out: segments[i] })
      : await stillSegment({ image: images[i].file, audio: audio[i], index: i, out: segments[i] });
  });
  const finalFile = path.join(workdir, `${slugify(script.title)}.mp4`);
  const result = await finalCut({ workdir, root: ROOT, segments, scenes: script.scenes, out: finalFile });
  log(`Video ready: ${path.relative(ROOT, finalFile)} (${result.duration.toFixed(1)} s, ${(result.size / 1048576).toFixed(1)} MB${result.music ? `, music: ${result.music}` : ""})`);
  await writeFile(path.join(workdir, "script.json"), JSON.stringify(script, null, 2));

  // 6. Deliver
  await sendVideo({ script, file: finalFile, size: result.size, duration: result.duration, notes });
  if (notes.length) log("Notes:\n  " + notes.join("\n  "));
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `## 🎬 ${script.title}\n${result.duration.toFixed(0)} s · ${script.scenes.length} scenes · voice: ${voice.provider}\n\n${notes.map((n) => `- ⚠️ ${n}`).join("\n")}\n\nDownload the video from **Artifacts** below.\n`,
    );
  }
}

main().catch(async (e) => {
  console.error(e);
  try {
    await sendFailure({ title: process.env.TITLE, error: e.stack || e.message });
  } catch (mailErr) {
    console.error("Could not send failure email:", mailErr.message);
  }
  process.exit(1);
});
