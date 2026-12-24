// Turns the user's story into a shot list: narration + picture + motion for each scene.
import Anthropic from "@anthropic-ai/sdk";
import { log } from "./util.js";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "language", "setting", "character_bible", "scenes"],
  properties: {
    title: { type: "string", description: "Short catchy title for the video." },
    language: { type: "string", description: "BCP-47 code of the narration language, e.g. en-US, sk-SK, cs-CZ." },
    setting: { type: "string", description: "One paragraph describing the town: architecture, era, colours, time of day, mood." },
    character_bible: {
      type: "string",
      description:
        "Fixed visual description of every recurring character (age, hair, clothes with colours, body shape) so every picture draws them the same. English.",
    },
    scenes: {
      type: "array",
      description: "6 to 12 scenes in order.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["narration", "image_prompt", "motion_prompt"],
        properties: {
          narration: { type: "string", description: "What the narrator says in this scene, in the story's language. 1-3 short sentences, max ~28 words." },
          image_prompt: {
            type: "string",
            description:
              "English. One vivid, concrete picture for this moment: who is where, doing what, camera framing (wide/medium/close-up), lighting. Vertical 9:16 composition. No text or letters in the image.",
          },
          motion_prompt: {
            type: "string",
            description: "English. One short sentence of gentle animation for an image-to-video model: character action + camera move.",
          },
        },
      },
    },
  },
};

const SYSTEM = `You are the head writer of a viral short-form animated series called "In This Town".
Every episode is a 35-75 second vertical video: a calm, slightly mysterious narrator describes a strange town and its unusual rule or secret, over cute flat 2D cartoon pictures (soft warm colours, rounded characters with big eyes and rosy cheeks, cozy storybook look).

How a great episode works:
- Scene 1 is the hook. Usually it opens with "In this town..." (translated naturally if the story is not English) and states the strange rule in one line.
- Then show how people live with the rule, escalate with concrete, visual details, introduce one main character the viewer follows.
- End with a twist, a reveal, or an eerie/funny last line that makes people rewatch or comment.
- Short spoken sentences. Present tense. No emojis, no hashtags, no stage directions inside narration.
- Every scene must be easy to draw as ONE picture.

You receive the user's story. Keep their plot, characters and ending. Write narration in the language the user asks for (or the language the story is written in).
Pictures and motion prompts are always in English.`;

export async function writeScript({ story, title, language, polish }) {
  if (!process.env.ANTHROPIC_API_KEY) {
    log("No ANTHROPIC_API_KEY — splitting the story without AI.");
    return simpleScript({ story, title, language });
  }
  const client = new Anthropic();
  const langLine = language && language !== "auto" ? `Narration language: ${language}.` : "Narration language: the same language the story is written in.";
  const polishLine = polish
    ? "You may tighten and rephrase the story so it plays well as a short video, but keep the plot and the ending."
    : "Keep the user's own sentences for the narration as much as possible; only split them into scenes (light trimming is OK).";

  log("Writing the shot list with Claude…");
  const res = await client.beta.messages.create({
    model: process.env.CLAUDE_MODEL || "claude-opus-5-6",
    max_tokens: 16000,
    // If a safety classifier declines, let the API re-serve the request on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `${langLine}\n${polishLine}\n${title ? `Working title: ${title}\n` : ""}\n<story>\n${story}\n</story>`,
      },
    ],
  });

  if (res.stop_reason === "refusal") {
    throw new Error(`Claude declined this story (${res.stop_details?.category ?? "no category"}). Try rewording it.`);
  }
  if (res.stop_reason !== "end_turn") throw new Error(`Script step stopped early: ${res.stop_reason}`);
  const text = res.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("Script step returned no text");
  const script = JSON.parse(text);
  if (!Array.isArray(script.scenes) || script.scenes.length === 0) throw new Error("Script has no scenes");
  script.scenes = script.scenes.filter((s) => s.narration?.trim());
  return script;
}

/** Free fallback used in test mode or when no Claude key is set. */
export function simpleScript({ story, title, language }) {
  const sentences = story
    .replace(/\s+/g, " ")
    .match(/[^.!?…]+[.!?…]*["”»]?/g)
    ?.map((s) => s.trim())
    .filter(Boolean) ?? [story];
  const scenes = [];
  let buf = "";
  for (const s of sentences) {
    if (buf && (buf + " " + s).split(" ").length > 24) {
      scenes.push(buf);
      buf = s;
    } else buf = buf ? `${buf} ${s}` : s;
  }
  if (buf) scenes.push(buf);
  return {
    title: title || sentences[0].slice(0, 60),
    language: language && language !== "auto" ? language : guessLanguage(story),
    setting: "A small cozy town at night with warm lit windows and purple sky.",
    character_bible: "A young man with short messy brown hair, big eyes, rosy cheeks, wearing a purple hoodie.",
    scenes: scenes.map((narration) => ({
      narration,
      image_prompt: narration,
      motion_prompt: "Slow gentle camera push in, characters breathe and blink.",
    })),
  };
}

function guessLanguage(text) {
  if (/[ľĺŕôä]/i.test(text)) return "sk-SK";
  if (/[ěůř]/i.test(text)) return "cs-CZ";
  if (/[äöüß]/i.test(text)) return "de-DE";
  if (/[ñ¿¡]/i.test(text)) return "es-ES";
  return "en-US";
}
