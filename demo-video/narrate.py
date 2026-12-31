"""Records the narrator, and cuts a recording into the lines of script.ts.

    python narrate.py record .cache/take.wav --speaker Aiden --seed 1
    python narrate.py cut .cache/take.wav

The recording can come from anywhere, such as a person with a microphone. It has
to have all of the lines, in order, with a short pause after each one. See
README.md for what to install.
"""

import argparse
import json
import subprocess
from math import gcd
from pathlib import Path

import numpy as np
import soundfile
from scipy.signal import resample_poly

ROOT = Path(__file__).parent
FOLDER = ROOT / "narration"
RATE = 48000


def read_script():
    """The passages, from the same file that the captions come from."""
    code = "import('./script.ts').then((m) => console.log(JSON.stringify(m.PASSAGES)))"
    answer = subprocess.run(
        ["node", "-e", code], cwd=ROOT, check=True, capture_output=True, text=True
    )
    return json.loads(answer.stdout)


def record(file, speaker, seed):
    import torch
    from qwen_tts import Qwen3TTSModel

    fast = torch.cuda.is_available()
    model = Qwen3TTSModel.from_pretrained(
        "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice",
        device_map="cuda" if fast else "cpu",
        dtype=torch.bfloat16 if fast else torch.float32,
    )
    # one go for everything, because the voice is a bit different in every take
    text = "\n".join(
        " ".join(line["say"] for line in passage["lines"]) for passage in read_script()
    )
    torch.manual_seed(seed)
    [sound], rate = model.generate_custom_voice(
        text=text, language="English", speaker=speaker, max_new_tokens=1000
    )
    soundfile.write(file, sound, rate)
    print(f"Wrote {len(sound) / rate:.1f} seconds to {file}.")


def resample(sound, old, new):
    shared = gcd(old, new)
    return resample_poly(sound, new // shared, old // shared).astype("float32")


def letters(text):
    return "".join(letter for letter in text.lower() if letter.isalpha())


def align(sound, words):
    """When each word starts and ends, and how sure that is."""
    import torch
    import torchaudio

    bundle = torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
    numbers = {label: number for number, label in enumerate(bundle.get_labels())}
    wave = torch.from_numpy(resample(sound, RATE, bundle.sample_rate))[None]
    with torch.inference_mode():
        emission, _ = bundle.get_model()(wave)
        emission = torch.log_softmax(emission, dim=-1)
    spelled = [letters(word).upper() for word in words]
    text = torch.tensor([[numbers[letter] for letter in "|".join(spelled)]])
    path, scores = torchaudio.functional.forced_align(emission, text)
    spans = torchaudio.functional.merge_tokens(path[0], scores[0].exp())
    frame = len(sound) / RATE / emission.shape[1]
    found = []
    for word in spelled:
        mine, spans = spans[: len(word)], spans[len(word) + 1 :]
        score = sum(span.score for span in mine) / len(mine)
        found.append((mine[0].start * frame, mine[-1].end * frame, score))
    return found


def loudness(sound):
    """How loud every hundredth of a second is."""
    size = RATE // 100
    count = len(sound) // size
    blocks = sound[: count * size].reshape(count, size)
    return np.sqrt((blocks**2).mean(axis=1) + 1e-12)


def cut(file):
    sound, rate = soundfile.read(file, dtype="float32", always_2d=True)
    sound = resample(sound.mean(axis=1), rate, RATE)
    sound *= 0.9 / np.abs(sound).max()
    lines = [line for passage in read_script() for line in passage["lines"]]
    words = [word for line in lines for word in line["say"].split()]
    times = align(sound, words)
    unsure = [word for word, (_, _, score) in zip(words, times) if score < 0.3]
    if len(unsure) > len(words) / 10:
        raise SystemExit("The recording does not have the lines of script.ts.")
    if unsure:
        print("Listen to these words, which are not clear:", ", ".join(unsure))

    levels = loudness(sound)
    quiet = max(0.012, np.percentile(levels, 10) * 2)
    borders = [0.0]
    count = 0
    for line in lines[:-1]:
        count += len(line["say"].split())
        # the middle of the longest pause around the end of the line
        low = int((times[count - 1][1] - 0.08) * 100)
        high = int((times[count][0] + 0.08) * 100)
        pauses = np.split(
            np.arange(low, high), np.flatnonzero(levels[low:high] > quiet)
        )
        pause = max(pauses, key=len)
        borders.append(float(pause.mean()) / 100)
    borders.append(len(sound) / RATE)

    for old in FOLDER.glob("*.flac"):
        old.unlink()
    summary = {}
    first = 0
    for index, line in enumerate(lines):
        mine = times[first : first + len(line["say"].split())]
        first += len(mine)
        # without the breaths before and after the line
        low = max(borders[index], mine[0][0] - 0.12)
        high = min(borders[index + 1], mine[-1][1] + 0.3)
        low, high = int(low * 100), int(high * 100)
        loud = low + np.flatnonzero(levels[low:high] > quiet)
        begin = max(low, loud[0] - 2) * RATE // 100
        end = min(high, loud[-1] + 7) * RATE // 100
        piece = sound[begin:end].copy()
        fade = RATE // 200
        piece[:fade] *= np.linspace(0, 1, fade)
        piece[-fade * 4 :] *= np.linspace(1, 0, fade * 4)
        soundfile.write(FOLDER / f"{line['id']}.flac", piece, RATE)
        said = [max(0.0, start - begin / RATE) for start, _, _ in mine]
        summary[line["id"]] = {
            "length": round(len(piece) / RATE, 3),
            "starts": [round(start, 3) for start in said],
        }
        print(f"{line['id']}: {len(piece) / RATE:.2f} s")
    (FOLDER / "lines.json").write_text(json.dumps(summary, indent=4) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    recorder = commands.add_parser("record")
    recorder.add_argument("file")
    recorder.add_argument("--speaker", default="Aiden")
    recorder.add_argument("--seed", type=int, default=1)
    commands.add_parser("cut").add_argument("file")
    chosen = parser.parse_args()
    if chosen.command == "record":
        record(chosen.file, chosen.speaker, chosen.seed)
    else:
        cut(chosen.file)


if __name__ == "__main__":
    main()
