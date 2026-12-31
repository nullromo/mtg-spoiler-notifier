# The demo video

Films the site and makes a video of about 45 seconds that shows what it does.
Everything on the screen in the video is the real site, with made-up decks in a
throwaway database, so a new run shows what the site looks like now.

The [Demo video](../.github/workflows/demo-video.yml) workflow does this for
every push and pull request that touches the site. The video is at the bottom of
the page of each run, for 90 days.

## Making the video

Node 22.18 or newer, Docker, ffmpeg, and Python with the packages in
`requirements.txt`.

```sh
(cd ../site && npm ci && npm run build)
npm ci
npx playwright install --only-shell chromium
pip install -r requirements.txt
npm run update-cards                # picks the newest cards
npm run render                      # writes out/spoilerpile-demo.mp4
npm run render -- --at 3,12.5       # only pictures of these moments
```

`--python` says which Python to use, and `--jobs` how many browsers film at the
same time.

## How it works

- [script.ts](script.ts) has what the narrator says, and the captions.
- [timeline.ts](timeline.ts) decides when everything happens: the clicks, the
  camera, the cards, the music, and the effects. The clicks wait for the words,
  so nothing else has to change when the recording does.
- [stage/](stage) is the page that is filmed. It has the site in a frame, and
  can draw any moment of the video. [render.ts](render.ts) goes through the
  moments, clicks where the cursor is, and takes a picture of each. Time only
  passes when a picture is taken, so a slow computer makes the same video. The
  cards that fly into the phone are delivered to the site as they get there. A
  rehearsal before the filming finds out where the site shows each of them, so
  they always end up in the right place.
- [soundtrack.py](soundtrack.py) makes the music and the effects, and mixes them
  with [narration/](narration).

## When the site changes

New looks need nothing. The clicks find buttons by their text, so when a button
gets another name, the run stops and says what is missing, and the target in
`timeline.ts` has to be changed. At the end, the run checks that the card was
filed, that the others were dismissed, and that the deck was saved.

## The cards

`npm run update-cards` downloads the current cards from Scryfall and picks the
ones that the video shows. No card is in more than one part of the video:

- The intro has the most expensive card of each of the 10 newest sets, in its
  ordinary printing. At least one of them is a land.
- The outro has the next most expensive card of each of those sets.
- The inbox has cards that were previewed lately, from as many sets as there
  are. When there are not enough of them, it also has cards from the newest set.
  The last card that comes in is the most expensive new creature that fits the
  deck in the video. It is the one that gets filed, waits beside the deck, and
  is dragged into it.

The workflow does this before it films. The picks are stored in
`data/picks.json`, for when Scryfall cannot be reached. The decks are written by
hand in [data/decks.ts](data/decks.ts) and `data/decks.json`.

## Changing the narrator

Change the lines in `script.ts`, and record them again. The voice is Ryan from
[Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), which runs locally. A
recording takes several minutes, and needs the packages in
`requirements-narrate.txt`. Aiden is another American voice, and every seed is a
different take:

```sh
python narrate.py record .cache/take.wav --speaker Ryan --seed 1
python narrate.py cut .cache/take.wav
```

`cut` works with any recording that has all of the lines in order, so a person
with a microphone can be the narrator too. The lines are stored in this repo,
because recording them takes too long to do for every video.
