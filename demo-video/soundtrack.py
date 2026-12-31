"""Makes the music and the effects, and mixes them with the narration.

    python soundtrack.py out/timeline.json out/soundtrack.wav

Everything except the voice is made from scratch here, so nothing in it belongs
to anybody else. The timeline says when everything happens.
"""

import json
import sys
from pathlib import Path

import numpy as np
import soundfile
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

RATE = 48000

# in LUFS, about as loud as video sites play things
LOUDNESS = -14

BEAT = 0.5
BAR = 4 * BEAT
NARRATION = Path(__file__).parent / "narration"

noise = np.random.default_rng(3)


def seconds(length):
    return np.arange(int(length * RATE)) / RATE


def hiss(count):
    return noise.standard_normal(count)


def filtered(sound, frequency, kind, order=2):
    sections = butter(order, frequency, kind, fs=RATE, output="sos")
    return sosfilt(sections, sound, axis=0)


def pitch(note):
    return 440 * 2 ** ((note - 69) / 12)


def sweep(frequencies):
    """A sine wave with a frequency that changes."""
    return np.sin(2 * np.pi * np.cumsum(frequencies) / RATE)


class Track:
    def __init__(self, length):
        self.sound = np.zeros((int(length * RATE), 2))

    def add(self, sound, at, gain=1.0, pan=0.0):
        first = int(at * RATE)
        if first < 0:
            sound, first = sound[-first:], 0
        sound = sound[: max(0, len(self.sound) - first)]
        if sound.ndim == 1:
            sides = np.sqrt([1 - pan, 1 + pan])
            sound = sound[:, None] * sides
        self.sound[first : first + len(sound)] += sound * gain


# --- instruments ---


def make_kick():
    t = seconds(0.42)
    body = sweep(46 + 130 * np.exp(-t * 34)) * np.exp(-t * 8)
    return np.tanh(1.7 * body) + 0.25 * np.exp(-t * 400) * hiss(len(t))


def make_clap():
    t = seconds(0.3)
    hands = sum(
        np.where(t > late, np.exp(-(t - late) * 160), 0) for late in (0, 0.011, 0.022)
    )
    return 0.5 * filtered(
        hiss(len(t)) * (np.exp(-t * 20) + hands), [900, 7000], "band"
    )


def make_hat(length, fade):
    t = seconds(length)
    return 0.4 * filtered(hiss(len(t)) * np.exp(-t * fade), 8500, "high")


def make_chord(notes, length, brightness):
    t = seconds(length)
    chord = np.zeros((len(t), 2))
    detunes = (0, -0.09, 0.09, -0.17, 0.17)
    for note in notes:
        for index, detune in enumerate(detunes):
            phase = pitch(note + detune) * t + noise.random()
            pan = (-1) ** index * min(0.8, abs(detune) * 4)
            wave = 2 * (phase % 1) - 1
            chord += np.stack([wave * (1 - pan), wave * (1 + pan)], 1) / len(detunes)
    chord = filtered(chord, brightness, "low")
    edges = np.minimum(1, np.minimum(t / 0.015, (t[-1] - t) / 0.05))
    return chord * edges[:, None]


def make_bass(note, length, fade):
    t = seconds(length)
    phase = pitch(note) * t
    wave = 2.2 * np.sin(2 * np.pi * phase) + 0.6 * (2 * (phase % 1) - 1)
    return filtered(np.tanh(wave) * np.exp(-t * fade), 700, "low")


def make_pluck(note):
    t = seconds(0.3)
    phase = pitch(note) * t
    wave = np.sin(2 * np.pi * phase) + 0.4 * np.sin(4 * np.pi * phase)
    return (wave + 0.2 * (2 * (phase % 1) - 1)) * np.exp(-t * 14)


# --- effects ---


def make_sweep(length, rising):
    count = int(length * RATE)
    sound = hiss(count)
    place = np.linspace(0, 1, count)
    out = np.zeros(count)
    bands = 24
    for band in range(bands):
        middle = (band + 0.5) / bands
        center = 300 * (5000 / 300) ** middle
        window = np.exp(-(((place - middle) / 0.09) ** 2))
        out += filtered(sound * window, [center * 0.7, center * 1.45], "band")
    shape = place**2.2 if rising else np.sin(np.pi * place) ** 1.6
    return 0.9 * out * shape


def make_impact():
    t = seconds(1.8)
    boom = sweep(34 + 70 * np.exp(-t * 9)) * np.exp(-t * 2.6)
    dust = filtered(hiss(len(t)) * np.exp(-t * 5), 2600, "low")
    return np.tanh(1.5 * (boom + 0.45 * dust))


def make_click(frequency):
    t = seconds(0.05)
    tone = np.sin(2 * np.pi * frequency * t) * np.exp(-t * 160)
    return 0.6 * (tone + 0.5 * hiss(len(t)) * np.exp(-t * 600))


def make_pop(frequency):
    t = seconds(0.14)
    return sweep(frequency * (1 + 0.6 * np.exp(-t * 50))) * np.exp(-t * 28)


def make_thwack():
    t = seconds(0.12)
    slap = filtered(hiss(len(t)) * np.exp(-t * 50), [250, 3800], "band")
    return slap + 0.7 * np.sin(2 * np.pi * 120 * t) * np.exp(-t * 40)


def make_chime(raised):
    out = Track(1.5)
    for index, note in enumerate((74, 77, 81, 86)):
        t = seconds(1.1)
        phase = 2 * np.pi * pitch(note + raised) * t
        bell = np.sin(phase) + 0.35 * np.sin(2.76 * phase) * np.exp(-t * 6)
        out.add(bell * np.exp(-t * 4.5), index * 0.07)
    return out.sound


EFFECTS = {
    "chime": lambda size: make_chime(size or 0),
    "click": lambda size: make_click(2100),
    "dismiss": lambda size: make_click(1500),
    "impact": lambda size: make_impact(),
    "pop": make_pop,
    "rise": lambda size: make_sweep(size, True),
    "thwack": lambda size: make_thwack(),
    "whoosh": lambda size: make_sweep(size, False),
}


# --- the music ---

# D minor, B flat, F, and C, with one more note on top
CHORDS = [
    (38, (62, 65, 69, 76)),
    (34, (58, 62, 65, 72)),
    (41, (60, 65, 69, 79)),
    (36, (60, 64, 67, 74)),
]
PATTERN = (0, 2, 1, 3, 2, 0, 3, 1)


def play(sections, drums, music):
    """Every section starts the chords over, so that a cut is also a new bar."""
    kick, clap = make_kick(), make_clap()
    closed, opened = make_hat(0.05, 75), make_hat(0.22, 16)
    kicks = []
    for section in sections:
        start, end, mood = section["from"], section["to"], section["mood"]
        full = mood == "full"
        for index, bar in enumerate(np.arange(start, end - 1e-6, BAR)):
            length = min(BAR, end - bar)
            root, notes = CHORDS[index % len(CHORDS)]
            loud = mood != "calm"
            music.add(
                make_chord(notes, length, 2600 if loud else 900),
                bar,
                0.17 if loud else 0.10,
            )
            if full:
                music.add(make_bass(root, min(0.5, length), 3.5), bar, 0.36)
            for step in range(int(round(length / (BEAT / 4)))):
                at = bar + step * BEAT / 4
                if full and step % 4 == 2:
                    music.add(make_bass(root, 0.2, 5), at, 0.42)
                if mood != "end" and (full or step % 2 == 0):
                    note = notes[PATTERN[step % len(PATTERN)]] + 12
                    side = 1 if step % 2 else -1
                    for echo, pan in enumerate((0.35, -0.6, 0.7)):
                        music.add(
                            make_pluck(note),
                            at + echo * 0.375,
                            0.06 * 0.45**echo,
                            pan * side,
                        )
        if full:
            for index, beat in enumerate(np.arange(start, end - 1e-6, BEAT)):
                kicks.append(beat)
                drums.add(kick, beat, 0.62)
                if index % 2:
                    drums.add(clap, beat, 0.34)
                for quarter in range(4):
                    at = beat + quarter * BEAT / 4
                    drums.add(closed, at, 0.13 if quarter % 2 else 0.2, 0.2)
                drums.add(opened, beat + BEAT / 2, 0.16, -0.2)
    for index, section in enumerate(sections):
        if section["mood"] == "end":
            # a hit with the logo, after a roll
            drums.add(kick, section["from"], 0.9)
            drums.add(clap, section["from"], 0.4)
            start = max(sections[index - 1]["from"], section["from"] - 1.75)
            for at in np.arange(start, section["from"] - 1e-6, BEAT / 4):
                much = (at - start) / (section["from"] - start)
                drums.add(clap, at, 0.05 + 0.16 * much)
    return kicks


# --- the mix ---


def loudness(sound, length):
    power = uniform_filter1d((sound**2).mean(axis=1), int(length * RATE))
    return np.sqrt(np.maximum(power, 0) + 1e-12)


def perceived_loudness(sound):
    """Loudness in LUFS as ITU-R BS.1770 defines it, for a rate of 48 kHz"""
    shelf = lfilter(
        [1.53512485958697, -2.69169618940638, 1.19839281085285],
        [1, -1.69065929318241, 0.73248077421585],
        sound,
        axis=0,
    )
    weighted = lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], shelf, axis=0)
    size, step = int(0.4 * RATE), int(0.1 * RATE)
    blocks = np.array([
        (weighted[first : first + size] ** 2).mean(axis=0).sum()
        for first in range(0, len(weighted) - size, step)
    ])
    # silence does not count, and neither do parts that are much quieter
    heard = blocks[blocks > 10 ** ((-70 + 0.691) / 10)]
    heard = heard[heard > heard.mean() / 10]
    return -0.691 + 10 * np.log10(heard.mean())


def narrate(lines, length):
    voice = Track(length)
    for line in lines:
        sound, rate = soundfile.read(NARRATION / f"{line['id']}.flac")
        assert rate == RATE
        voice.add(sound, line["at"])
    sound = filtered(voice.sound, 75, "high")
    # a bit more presence, and the loud words closer to the quiet ones. More
    # than this makes the voice sound processed
    sound += 0.18 * filtered(sound, 3500, "high", 1)
    level = loudness(sound, 0.05)
    limit = 0.5 * np.percentile(level[level > 0.02], 80)
    sound *= np.where(level > limit, (limit / level) ** 0.35, 1)[:, None]
    sound /= np.percentile(loudness(sound, 0.4), 95)
    # a small room around it
    t = seconds(0.3)
    room = hiss((len(t), 2)) * np.exp(-t * 17)[:, None]
    room /= np.sqrt((room**2).sum(axis=0))
    wet = np.stack(
        [fftconvolve(sound[:, side], room[:, side])[: len(sound)] for side in (0, 1)],
        axis=1,
    )
    return 0.16 * (sound + 0.035 * filtered(wet, 400, "high"))


def main():
    timeline = json.loads(Path(sys.argv[1]).read_text())
    length = timeline["length"]
    drums, music, effects = Track(length), Track(length), Track(length)
    kicks = play(timeline["music"], drums, music)
    for sound in timeline["sounds"]:
        make = EFFECTS[sound["name"]]
        effects.add(
            make(sound.get("size")), sound["at"], sound["gain"], sound["pan"]
        )
    voice = narrate(timeline["lines"], length)

    # the music makes room for the voice, and for every kick
    talking = np.clip(loudness(voice, 0.22) / 0.1, 0, 1)
    talking = uniform_filter1d(talking, int(0.12 * RATE))[:, None]
    pump = np.ones(len(voice))
    dip = 0.35 + 0.65 * np.clip(seconds(0.32) / 0.3, 0, 1) ** 0.8
    for kick in kicks:
        first = int(kick * RATE)
        part = pump[first : first + len(dip)]
        part[:] = np.minimum(part, dip[: len(part)])
    backing = (
        0.56 * music.sound * pump[:, None] * (1 - 0.62 * talking)
        + 0.54 * drums.sound * (1 - 0.5 * talking)
        + 0.54 * effects.sound * (1 - 0.35 * talking)
    )
    mix = 1.55 * voice + backing
    fade = int(1.3 * RATE)
    mix[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.5

    said = talking[:, 0] > 0.6
    level = [
        20 * np.log10(np.sqrt((part[said] ** 2).mean())) for part in (1.55 * voice, backing)
    ]
    print(f"The voice is {level[0] - level[1]:.1f} dB louder than the rest.")

    # loud peaks are rounded off a little, and not cut off
    mix *= 0.98 / np.percentile(np.abs(mix).max(axis=1), 99.97)
    over = np.abs(mix) > 0.8
    mix[over] = np.sign(mix[over]) * (
        0.8 + 0.18 * np.tanh((np.abs(mix[over]) - 0.8) / 0.18)
    )
    mix *= min(1, 10 ** ((LOUDNESS - perceived_loudness(mix)) / 20))
    soundfile.write(sys.argv[2], mix.astype("float32"), RATE, subtype="PCM_24")


if __name__ == "__main__":
    main()
