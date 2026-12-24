# 🌙 In This Town — Story Studio

Write a story on your phone → get a finished vertical animated short (pictures, animation, narration, captions, music) in your Gmail.

Made by Karolko & Claude.

```
📱 GitHub Pages form  ──►  ⚙️ GitHub Actions (free cloud computer)
                              1. Claude writes the shot list (scenes, picture + motion prompts)
                              2. ElevenLabs records the narrator (or a free voice)
                              3. Higgsfield draws every scene in one consistent style
                              4. Higgsfield animates each picture into a clip
                              5. ffmpeg edits: timing, TikTok-style captions, music
                              6. Gmail sends you the .mp4
```

Nothing runs on your PC. Once it's set up you only need your phone.

---

## Setup (one time, ~20 minutes)

### 1. Put this folder on GitHub
1. Create a free account at github.com if you don't have one.
2. **New repository** → name it `in-this-town-studio` → **Public** → Create.
3. Upload everything in this folder **except** `node_modules` and `out`:
   - Easiest: install **GitHub Desktop**, *Add existing repository* → this folder → Publish.
   - Or on the website: *Add file → Upload files* and drag the files and folders in (make sure the `.github` folder is included).

> The repo must be **public** for free GitHub Pages and free unlimited Actions minutes. Your API keys stay secret (step 3), but the story text you submit can be seen in the repo's Actions tab.

### 2. Turn on the phone page
Repo → **Settings → Pages** → *Source: Deploy from a branch* → Branch `main`, folder **`/docs`** → Save.
After a minute your page is at `https://<your-github-name>.github.io/in-this-town-studio/`. Open it on your phone and use *Add to Home Screen* so it feels like an app.

### 3. Add your keys
Repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Where to get it | Needed? |
|---|---|---|
| `ANTHROPIC_API_KEY` | platform.claude.com → API keys | ✅ writes the scenes |
| `HF_API_KEY_ID` and `HF_API_KEY_SECRET` | cloud.higgsfield.ai → API keys | ✅ pictures + animation |
| `ELEVENLABS_API_KEY` | elevenlabs.io → Profile → API keys | optional (free voice used without it) |
| `GMAIL_ADDRESS` | your Gmail address | ✅ |
| `GMAIL_APP_PASSWORD` | myaccount.google.com/apppasswords (needs 2-Step Verification on) — the 16-letter code | ✅ |
| `MAIL_TO` | another address to receive videos | optional (defaults to `GMAIL_ADDRESS`) |

### 4. Connect your phone
1. github.com/settings/personal-access-tokens/new → **Fine-grained token**.
2. *Repository access*: Only select repositories → `in-this-town-studio`.
3. *Permissions → Repository permissions → Actions*: **Read and write**. Generate.
4. Open your page on the phone → ⚙️ → paste the token → Save. (It is stored only in that phone's browser.)

### 5. First test
On the page choose **🧪 Test** and send any story. In a few minutes you get a video with placeholder pictures — that proves GitHub, the voice and Gmail work without spending credits. Then try **🖼️ Stills** and **🎬 Animated**.

---

## Using it
- **🎬 Animated** – every scene becomes a Higgsfield clip (best look, most credits, ~10–25 min).
- **🖼️ Stills** – Higgsfield pictures with smooth pan & zoom (cheaper, ~5 min).
- **🧪 Test** – free placeholders, to check the setup.
- **Language** – narration language. Slovak, Czech and many more work with ElevenLabs' multilingual voice.
- **Voice** – pick a preset, paste any ElevenLabs voice ID (your own cloned voice too), or the free voice.

If something fails you get an email with the reason. Each run also keeps the video for 7 days under the run's **Artifacts** (page → *Details*).

## Customising
- **Art style** – replace `assets/style-reference.png` with a picture in the look you want. Every scene copies its style. The style text is in `pipeline/visuals.js` (`STYLE`).
- **Background music** – drop `.mp3` files into `assets/music/` (a random one is used per video, quietly under the voice).
- **Writing style** – the series "rules" Claude follows are in `pipeline/script.js` (`SYSTEM`).
- **Models / settings without code** – Settings → Secrets and variables → Actions → **Variables**:
  - `HF_IMAGE_MODEL` (default `alibaba/qwen-image-3/edit`), `HF_VIDEO_MODEL` (default `wan/v2.6/image-to-video`), `HF_VIDEO_RESOLUTION` (`480p`/`720p`/`1080p`)
  - `ELEVENLABS_VOICE_ID` (default narrator), `MUSIC_VOLUME` (default `0.10`)

## Running on your PC (optional)
```powershell
npm install
node pipeline/make-video.js --test --story-file examples/everyone-sleeps-outside.txt
```
Set the same keys as environment variables to run the real thing locally. The result lands in `out/`.
