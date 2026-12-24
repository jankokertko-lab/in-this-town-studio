// Narration: ElevenLabs when a key is set, otherwise a free neural voice (edge-tts), otherwise silence (local tests).
import { writeFile } from "node:fs/promises";
import { ffmpeg, run, retry } from "./util.js";

const DEFAULT_ELEVEN_VOICE = process.env.ELEVENLABS_VOICE_ID || "nPczCjzI2devNBz1zQrb"; // "Brian"

// Free voices per language (Microsoft neural voices via edge-tts).
const EDGE_VOICES = {
  en: "en-US-AndrewNeural",
  sk: "sk-SK-LukasNeural",
  cs: "cs-CZ-AntoninNeural",
  de: "de-DE-ConradNeural",
  es: "es-ES-AlvaroNeural",
  pl: "pl-PL-MarekNeural",
  hu: "hu-HU-TamasNeural",
  fr: "fr-FR-HenriNeural",
  it: "it-IT-DiegoNeural",
};

let edgeAvailable;
async function hasEdgeTts() {
  if (edgeAvailable === undefined) {
    edgeAvailable = await run("edge-tts", ["--version"]).then(() => true, () => false);
  }
  return edgeAvailable;
}

/** Decide once per video which narrator to use. */
export async function pickVoice(choice = "auto") {
  if (choice.startsWith("eleven:") && process.env.ELEVENLABS_API_KEY) {
    return { provider: "elevenlabs", id: choice.slice(7) };
  }
  if (choice === "auto" && process.env.ELEVENLABS_API_KEY) {
    return { provider: "elevenlabs", id: DEFAULT_ELEVEN_VOICE };
  }
  if (await hasEdgeTts()) return { provider: "edge" };
  return { provider: "silent" };
}

export async function speak({ voice, text, prevText, nextText, language, out }) {
  if (voice.provider === "elevenlabs") {
    return retry(() => eleven({ voiceId: voice.id, text, prevText, nextText, out }), { label: "ElevenLabs" });
  }
  if (voice.provider === "edge") {
    const lang = (language || "en").slice(0, 2).toLowerCase();
    const v = process.env.EDGE_VOICE || EDGE_VOICES[lang] || EDGE_VOICES.en;
    return retry(() => run("edge-tts", ["--voice", v, "--rate", "-5%", "--text", text, "--write-media", out]), { label: "edge-tts" });
  }
  // Silent placeholder: roughly the time it would take to read the text.
  const secs = Math.max(2, text.split(/\s+/).length * 0.4);
  await ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", secs.toFixed(2), "-c:a", "libmp3lame", "-b:a", "128k", out]);
}

async function eleven({ voiceId, text, prevText, nextText, out }) {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text,
      model_id: process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2",
      previous_text: prevText || undefined,
      next_text: nextText || undefined,
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`ElevenLabs ${res.status}: ${body.slice(0, 300)}`);
    // Out of credits / bad key: don't keep retrying.
    if (res.status === 401 || res.status === 402) err.fatal = true;
    throw err;
  }
  await writeFile(out, Buffer.from(await res.arrayBuffer()));
}
