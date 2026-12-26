"""Makes the rain loop from the recording that CREDITS.md names, which is not in the repository.

    python3 art/rain.py light-rain-ambience.wav

Needs ffmpeg and numpy. src/street/sound.ts has to know the lead and the length below.
"""

import subprocess
import sys

import numpy as np

rate = 44_100
# Seconds. The start of the recording has a burst of drops that would be noticed each time around.
skipped = 1.0
length = 23.0
overlap = 2.0
# The file has more than one round, because MP3 adds a little silence at its ends.
lead = 0.2
# The rumble below this, in hertz, is wind and handling.
lowest = 90
# In decibels. Single drops louder than this would be noticed each time around too.
level = -26.0
loudest = -11.0


def samples(seconds):
    return round(seconds * rate)


def decibels(value):
    return 20 * np.log10(value)


source, target = sys.argv[1], "assets/street/rain.mp3"
raw = subprocess.run(
    ["ffmpeg", "-v", "error", "-i", source, "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"],
    check=True,
    capture_output=True,
).stdout
sound = np.frombuffer(raw, "<f4").astype(float)[samples(skipped) :][: samples(length + overlap)]
assert len(sound) == samples(length + overlap), "The recording is too short"

# It gets a little louder toward the end, which would be a step down at the start of each round.
blocks = sound[: len(sound) // rate * rate].reshape(-1, rate)
loudness = decibels(np.median(np.abs(blocks), axis=1))
slope, start = np.polyfit(np.arange(len(loudness)) + 0.5, loudness, 1)
sound /= 10 ** ((start + slope * np.arange(len(sound)) / rate) / 20)

# What comes after the end fades out over the start, so that the end leads into the start.
loop = sound[: samples(length)].copy()
turn = np.linspace(0, np.pi / 2, samples(overlap))
loop[: len(turn)] = loop[: len(turn)] * np.sin(turn) + sound[samples(length) :] * np.cos(turn)

# From here on everything goes around, like the loop.
spectrum = np.fft.rfft(loop)
frequencies = np.fft.rfftfreq(len(loop), 1 / rate)
spectrum *= np.clip((frequencies - lowest * 0.6) / (lowest * 0.4), 0, 1)
loop = np.fft.irfft(spectrum, len(loop))
loop *= 10 ** (level / 20) / np.sqrt(np.mean(loop**2))

# Turns single loud drops down, starting just before each.
reach = samples(0.004)
limit = 10 ** (loudest / 20)
peaks = np.max([np.roll(np.abs(loop), shift) for shift in range(-reach, reach + 1)], axis=0)
window = np.hanning(2 * reach + 1)
gain = np.minimum(1, limit / np.maximum(peaks, 1e-9))
around = np.concatenate([gain[-reach:], gain, gain[:reach]])
loop *= np.convolve(around, window / window.sum(), "valid")

around = np.concatenate([loop[-samples(lead) :], loop, loop[: samples(lead)]])
subprocess.run(
    ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-"]
    + ["-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "64k", target],
    input=around.astype("<f4").tobytes(),
    check=True,
)
