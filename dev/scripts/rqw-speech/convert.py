# One time: turns Silero v5_ru.pt into three ONNX graphs and one table for speak.js of rqw-speech.
# The command stands in the README of the module.
import json
import math
import sys

import torch
import torch.nn.functional as F
from torch import nn

source, out = sys.argv[1], sys.argv[2]
package = torch.package.PackageImporter(source).load_pickle("tts_models", "model").packages[0]
tts, accentor, homosolver = package.models[0], package.accentor.accentor, package.accentor.homosolver


def fill(module, original):
    names = module.state_dict().keys()
    module.load_state_dict({name: value for name, value in original.state_dict().items() if name in names})
    return module.eval()


class Position(nn.Module):
    def __init__(self, size):
        super().__init__()
        self.scale = nn.Parameter(torch.zeros(1))
        self.register_buffer("pe", torch.zeros(5000, 1, size))

    def forward(self, x):
        return x + self.scale * self.pe[: x.shape[1], 0]


class Layer(nn.Module):
    def __init__(self, size, inner):
        super().__init__()
        self.self_attn = nn.MultiheadAttention(size, 2, batch_first=True)
        self.conv1, self.conv2 = nn.Conv1d(size, inner, 9, padding=4), nn.Conv1d(inner, size, 1)
        self.norm1, self.norm2 = nn.LayerNorm(size), nn.LayerNorm(size)

    def forward(self, x):
        x = self.norm1(x + self.self_attn(x, x, x, need_weights=False)[0]).transpose(1, 2)
        return self.norm2((x + self.conv2(F.relu(self.conv1(x)))).transpose(1, 2))


class Encoder(nn.Module):
    def __init__(self, size, inner):
        super().__init__()
        self.pos_encoder = Position(size)
        self.layers = nn.ModuleList(Layer(size, inner) for _ in range(4))
        self.norm = nn.LayerNorm(size)

    def forward(self, x):
        x = self.pos_encoder(x)
        for layer in self.layers:
            x = layer(x)
        return self.norm(x)


class Predictor(nn.Module):
    def __init__(self):
        super().__init__()
        self.embedding, self.speaker_embedding = nn.Embedding(47, 64), nn.Embedding(5, 64)
        self.transformer, self.lin = Encoder(64, 64), nn.Linear(64, 1)

    def forward(self, ids, speaker):
        return self.lin(self.transformer(self.embedding(ids) + self.speaker_embedding(speaker)[:, None]))[..., 0]


class Decoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.pos_encoder, self.norm = Position(128), nn.LayerNorm(128)
        self.pre_vanilla_layers = nn.ModuleList([Layer(128, 512)])
        self.shorten_layers = nn.ModuleList([Layer(128, 512), Layer(128, 512)])
        self.post_vanilla_layers = nn.ModuleList([Layer(128, 512)])
        self.upsample = nn.ModuleDict({"proj": nn.Linear(128, 384)})

    def forward(self, x):
        length = x.shape[1]
        x = self.pre_vanilla_layers[0](self.pos_encoder(x))
        x = F.pad(x, (0, 0, 0, (3 - length % 3) % 3))
        short = F.avg_pool1d(x.transpose(1, 2), 3, 3).transpose(1, 2)
        # Silero throws the result of shorten_layers[0] away.
        short = self.upsample["proj"](self.shorten_layers[1](short)).reshape(1, -1, 128)
        return self.norm(self.post_vanilla_layers[0]((x + short)[:, :length]))


class Mel(nn.Module):
    def __init__(self):
        super().__init__()
        self.embedding, self.speaker_embedding = nn.Embedding(47, 128), nn.Embedding(5, 128)
        self.encoder, self.decoder = Encoder(128, 512), Decoder()
        self.pitch_proj, self.lin = nn.Conv1d(1, 128, 3, padding=1), nn.Linear(128, 192)

    def forward(self, ids, speaker, durations, pitch):
        x = self.encoder(self.embedding(ids)) + self.speaker_embedding(speaker)[:, None]
        x = x + self.pitch_proj(pitch[:, None]).transpose(1, 2)
        x = torch.repeat_interleave(x[0], durations, dim=0).reshape(1, -1, 128)
        return self.lin(self.decoder(x)).transpose(1, 2)


class ConvNext(nn.Module):
    def __init__(self):
        super().__init__()
        self.dwconv, self.norm = nn.Conv1d(512, 512, 7, padding=3, groups=512), nn.LayerNorm(512, eps=1e-6)
        self.pwconv1, self.pwconv2 = nn.Linear(512, 1536), nn.Linear(1536, 512)
        self.gamma = nn.Parameter(torch.zeros(512))

    def forward(self, x):
        y = self.pwconv2(F.gelu(self.pwconv1(self.norm(self.dwconv(x).transpose(1, 2)))))
        return x + (self.gamma * y).transpose(1, 2)


class Backbone(nn.Module):
    def __init__(self):
        super().__init__()
        self.embed, self.norm = nn.Conv1d(192, 512, 7, padding=3), nn.LayerNorm(512, eps=1e-6)
        self.convnext = nn.ModuleList(ConvNext() for _ in range(8))
        self.final_layer_norm = nn.LayerNorm(512, eps=1e-6)

    def forward(self, x):
        x = self.norm(self.embed(x).transpose(1, 2)).transpose(1, 2)
        for block in self.convnext:
            x = block(x)
        return self.final_layer_norm(x.transpose(1, 2))


class Wave(nn.Module):
    """Inverse FFT of 2400 points with a step of 600, then the 48 to 24 kHz filter of Silero."""

    def __init__(self):
        super().__init__()
        self.out = nn.Linear(512, 2402)
        turn = 2 * math.pi / 2400 * (torch.arange(1201)[:, None] * torch.arange(1201) % 2400).double()
        twice = torch.full((1201, 1), 2 / 2400).double()
        twice[0] = twice[-1] = 1 / 2400
        self.register_buffer("cos", (turn.cos() * twice).float())
        self.register_buffer("sin", (turn.sin() * twice).float())
        self.register_buffer("window", torch.hann_window(2400).reshape(1, 4, 600))
        self.register_buffer("below12k", package.wrapped_jit_v.pqmf_2.H[:1])

    def overlap(self, frames):
        return sum(F.pad(frames[:, i], (0, 0, i, 3 - i)) for i in range(4)).reshape(-1)[900:-900]

    def forward(self, x):
        x = self.out(x)[0]
        loud = torch.exp(x[:, :1201]).clamp(max=100)
        even, odd = (loud * x[:, 1201:].cos()) @ self.cos, (loud * x[:, 1201:].sin()) @ self.sin
        frames = torch.cat([even - odd, (even + odd)[:, 1:-1].flip(1)], 1).reshape(-1, 4, 600)
        sound = self.overlap(frames * self.window) / self.overlap((self.window ** 2).expand(frames.shape[0], 4, 600))
        return F.conv1d(sound[None, None], self.below12k, padding=31, stride=2)[0, 0]


class Speech(nn.Module):
    def __init__(self):
        super().__init__()
        self.durations = fill(Predictor(), tts.dur_predictor.dur_pred)
        self.pitch = fill(Predictor(), tts.pitch_predictor.pitch_pred)
        self.mel = fill(Mel(), tts.tacotron)
        self.backbone, self.wave = fill(Backbone(), tts.vocoder.backbone), Wave()
        self.wave.out.load_state_dict(tts.vocoder.head.out.state_dict())

    def forward(self, ids, speaker):
        length = (torch.exp(self.durations(ids, speaker)[0]) - 1).clamp(min=0).round()
        length = torch.cat([length[:1].clamp(max=5), length[1:-3], length[-3:-2].clamp(max=13),
                            torch.full((1,), 13.0), length[-1:].clamp(max=7)])
        pitch = self.pitch(ids, speaker)
        pitch = torch.where(pitch.abs() < 0.001, 0.0, pitch)
        return self.wave(self.backbone(self.mel(ids, speaker, length.long(), pitch)))


class Accent(nn.Module):
    """Letter groups of words: the stressed vowel and the letter for yo, both with their probability."""

    def __init__(self):
        super().__init__()
        self.weight = nn.Parameter(accentor.model.embedding.weight.data)
        heads = [nn.Sequential(nn.Linear(16, 64), nn.ReLU(), nn.Linear(64, 128), nn.ReLU(), nn.Linear(128, 64),
                               nn.ReLU(), nn.Linear(64, size)) for size in (10, 7)]
        self.stress, self.yo = fill(heads[0], accentor.model.stress_clf), fill(heads[1], accentor.model.yo_clf)

    def forward(self, groups, mask):
        x = (self.weight[groups] * mask[..., None]).sum(1) / mask.sum(1, keepdim=True)
        return (*self.stress(x).softmax(1).max(1), *self.yo(x).softmax(1).max(1))


class BertLayer(nn.Module):
    def __init__(self, layer):
        super().__init__()
        attention, inner = getattr(layer.attention, "self"), layer.output
        self.parts = nn.ModuleList(fill(nn.Linear(*reversed(part.weight.shape)), part) for part in (
            attention.query, attention.key, attention.value, layer.attention.output.dense,
            layer.intermediate.dense, inner.dense))
        self.norms = nn.ModuleList(fill(nn.LayerNorm(312, eps=1e-12), part)
                                   for part in (layer.attention.output.LayerNorm, inner.LayerNorm))

    def forward(self, x):
        batch, length = x.shape[0], x.shape[1]
        query, key, value = (part(x).reshape(batch, length, 12, 26).transpose(1, 2) for part in self.parts[:3])
        y = F.scaled_dot_product_attention(query, key, value).transpose(1, 2).reshape(batch, length, 312)
        x = self.norms[0](x + self.parts[3](y))
        return self.norms[1](x + self.parts[5](F.gelu(self.parts[4](x))))


class Homograph(nn.Module):
    """One sentence per homograph, start and end are its marks: 0 or 1, the number of the reading."""

    def __init__(self):
        super().__init__()
        bert = homosolver.model.bert
        table = bert.embeddings
        self.register_buffer("words", table.word_embeddings.weight.data)
        self.register_buffer("scale", bert.scale.float())
        self.register_buffer("zero", bert.zero_point.float())
        self.register_buffer("rest", (table.position_embeddings.weight + table.token_type_embeddings.weight[0]).data)
        self.norm = fill(nn.LayerNorm(312, eps=1e-12), table.LayerNorm)
        self.layers = nn.ModuleList(BertLayer(getattr(bert.encoder.layer, str(i))) for i in range(3))
        self.head = nn.ModuleList([fill(nn.Linear(624, 256), getattr(homosolver.model.homo_clf, "0")),
                                   fill(nn.Linear(256, 1), getattr(homosolver.model.homo_clf, "3"))])

    def forward(self, ids, start, end):
        x = self.norm((self.words[ids].float() - self.zero) * self.scale + self.rest[: ids.shape[1]])
        for layer in self.layers:
            x = layer(x)
        place = torch.arange(ids.shape[1])[None]
        mark = (place == start[:, None]).float()[..., None]
        word = ((place > start[:, None]) & (place < end[:, None])).float()[..., None]
        x = torch.cat([(x * mark).sum(1), (x * word).sum(1) / word.sum(1)], 1)
        return (self.head[1](F.relu(self.head[0](x)))[:, 0] > 0).long()


def save(module, example, names, sizes, results, name):
    shapes = tuple({i: torch.export.Dim(size, min=2, max=4096) for i, size in enumerate(axes) if size} for axes in sizes)
    torch.onnx.export(module.eval(), example, f"{out}/{name}.onnx", input_names=names, output_names=results,
                      dynamic_shapes=shapes, opset_version=18, dynamo=True, external_data=False)


if __name__ == "__main__":
    torch.set_grad_enabled(False)
    ids = torch.randint(5, 44, (1, 40))
    save(Speech(), (ids, torch.tensor([4])), ["ids", "speaker"], [(None, "T"), (None,)], ["sound"], "speech")
    save(Accent(), (ids.reshape(4, 10), torch.ones(4, 10)), ["groups", "mask"], [("W", "G"), ("W", "G")],
         ["stressSure", "stress", "yoSure", "yo"], "accent")
    save(Homograph(), (ids.reshape(4, 10), torch.full((4,), 2), torch.full((4,), 5)), ["ids", "start", "end"],
         [("N", "L"), ("N",), ("N",)], ["reading"], "homograph")
    table = {
        "letters": package.symbol_to_id,
        "speakers": package.speaker_to_ids[0],
        "groups": " ".join(sorted(accentor.model.embedding.ngram_dict, key=accentor.model.embedding.ngram_dict.get)),
        "exceptions": accentor.exceptions,
        "homographs": {word: sorted(readings) for word, readings in homosolver.homodict.items()},
        "pieces": " ".join(sorted(homosolver.tokenizer.vocab, key=homosolver.tokenizer.vocab.get)),
    }
    json.dump(table, open(f"{out}/table.json", "w"), ensure_ascii=False)
