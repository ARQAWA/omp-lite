# Silero: lines of text from stdin, raw mono f32le sound to stdout, line by line.
import sys

import torch

path, speaker, rate = sys.argv[1], sys.argv[2], int(sys.argv[3])
model = torch.package.PackageImporter(path).load_pickle("tts_models", "model")
pause = bytes(4 * (rate * 3 // 10))
for line in sys.stdin:
    sound = model.apply_tts(text=line, speaker=speaker, sample_rate=rate)
    sys.stdout.buffer.write(sound.numpy().tobytes() + pause)
    sys.stdout.buffer.flush()
