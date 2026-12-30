"""Makes the metronome's spoken clips in voice/ with Kokoro-82M (Apache 2.0), voice af_heart.

Needs: pip install kokoro-onnx==0.7.0 (in a virtual environment), plus kokoro-v1.0.int8.onnx and
voices-v1.0.bin from https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
kept outside the repo.

Run: python tools/make_voice.py <folder with the two model files>
A new word also goes into WORDS in voice.js and the voice list in sw.js (bump CACHE_NAME).
"""
import os
import sys
import wave

import numpy as np
from kokoro_onnx import Kokoro

if len(sys.argv) != 2:
    sys.exit(__doc__)
models = sys.argv[1]
out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'voice')
tts = Kokoro(os.path.join(models, 'kokoro-v1.0.int8.onnx'), os.path.join(models, 'voices-v1.0.bin'))

# file name -> IPA
WORDS = {
    '1': 'wˈʌn', '2': 'tˈuː', '3': 'θɹˈiː', '4': 'fˈɔːɹ', '5': 'fˈaɪv', '6': 'sˈɪks', '7': 'sˈɛvən', '8': 'ˈeɪt',
    '9': 'nˈaɪn', '10': 'tˈɛn', '11': 'ɪlˈɛvən', '12': 'twˈɛlv', 'and': 'ˈænd', 'e': 'ˈiː', 'a': 'ˈʌ',
    'ta': 'tˈɑː', 'ti': 'tˈiː', 'ki': 'kˈiː', 'tri': 'tɹˈiː', 'o': 'ˈoʊ', 'la': 'lˈɑː', 'tum': 'tˈʌm',
    'tim': 'tˈɪm', 'ka': 'kˈɑː', 'taa': 'tˈɑːɑː', 'syn': 'sˈɪn', 'co': 'kˈoʊ', 'pa': 'pˈɑː',
    'trip': 'tɹˈɪ', 'plet': 'plˈət',
}


def save(word, samples, rate):
    data = (samples * (0.8 / np.abs(samples).max()) * 32767).astype('<i2')
    with wave.open(os.path.join(out_dir, word + '.wav'), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(data.tobytes())


for word, ipa in WORDS.items():
    x, rate = tts.create(ipa, voice='af_heart', speed=1.3, is_phonemes=True)
    loud = np.nonzero(np.abs(x) >= np.abs(x).max() * 0.08)[0]
    save(word, x[max(0, loud[0] - int(rate * 0.005)):loud[-1] + int(rate * 0.03)], rate)


# Kokoro does not produce a hiss from a lone consonant, so 'sh' and 'h' are band-passed noise
def hiss(word, seconds, low, high, rate=24000):
    n = int(rate * seconds)
    spectrum = np.fft.rfft(np.random.default_rng(1).standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / rate)
    spectrum *= 1 / (1 + (low / np.maximum(f, 1)) ** 8) / (1 + (f / high) ** 8)
    x = np.fft.irfft(spectrum, n)
    fade_in, fade_out = int(rate * 0.015), int(rate * 0.08)
    x[:fade_in] *= np.linspace(0, 1, fade_in)
    x[-fade_out:] *= np.linspace(1, 0, fade_out)
    save(word, x, rate)


hiss('sh', 0.3, 2000, 6500)
hiss('h', 0.22, 1500, 5000)
print(len(WORDS) + 2, 'clips written to', os.path.normpath(out_dir))
