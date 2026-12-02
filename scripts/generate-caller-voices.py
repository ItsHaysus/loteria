#!/usr/bin/env python3
"""Generate Lotería's synthetic caller samples and packs from local Qwen checkpoints."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

os.environ["HF_HUB_OFFLINE"] = "1"

ROOT = Path(__file__).resolve().parents[1]
REFERENCE_TEXT = "¡Corre y se va con…! ¡El gallo! ¡La sandía! ¡El violonchelo! ¡Las jaras!"
PROFILES = {
    "adult-woman": "Mujer adulta, con voz cálida de registro medio, resonante y segura.",
    "girl": "Niña en edad escolar, con voz ligera y aguda, alegre y natural al hablar.",
    "boy": "Niño de unos diez años, con voz clara de tono medio para su edad, sin falsete. Ritmo juguetón.",
}
STYLE = (
    "Español nativo del centro de México. Canta las cartas de lotería en una reunión familiar, "
    "con sonrisa en la voz. Proyecta con alegría sin gritar. Dale un leve ascenso a «Corre y se va "
    "con» para invitar a escuchar. Haz pausas breves entre cartas, marca la sílaba tónica y cierra "
    "cada nombre con una caída corta y segura. Dicción clara y ritmo de pregón hablado, a un paso "
    "ágil y natural. Sin melodía, música, efectos ni ruido de fondo."
)
GENERATION = {"do_sample": True, "temperature": 0.85, "top_p": 0.95, "top_k": 50, "max_new_tokens": 512}
SPOKEN_NAMES = {"El Violoncello": "El violonchelo"}


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def model_path(path):
    path = Path(path).resolve()
    if not (path / "config.json").is_file():
        raise argparse.ArgumentTypeError(f"Local model config not found in {path}")
    return path


def load_model(path, device):
    import torch
    from qwen_tts import Qwen3TTSModel

    dtype = torch.bfloat16 if device.startswith("cuda") else torch.float32
    model = Qwen3TTSModel.from_pretrained(
        str(path), device_map=device, dtype=dtype, attn_implementation="sdpa", local_files_only=True,
    )
    return model, torch


def settings(args):
    from importlib.metadata import version

    return {
        "model_revision": args.revision,
        "qwen_tts": version("qwen-tts"),
        "torch": version("torch"),
        "device": args.device,
        "dtype": "bfloat16" if args.device.startswith("cuda") else "float32",
        "attention": "sdpa",
        "language": "Spanish",
        "generation": GENERATION,
    }


def samples(args, output):
    import soundfile as sf

    model, torch = load_model(args.model, args.device)
    manifest = {**settings(args), "reference_text": REFERENCE_TEXT, "profiles": {}}
    for i, (voice, description) in enumerate(PROFILES.items()):
        seed = args.seed + i
        torch.manual_seed(seed)
        instruction = f"{description} {STYLE}"
        waves, rate = model.generate_voice_design(
            text=REFERENCE_TEXT, language="Spanish", instruct=instruction, **GENERATION,
        )
        file = output / f"{voice}.wav"
        sf.write(file, waves[0], rate, subtype="PCM_16")
        manifest["profiles"][voice] = {
            "file": file.name, "sha256": sha256(file), "seed": seed, "instruction": instruction,
        }
        print(f"Generated {file.name}", flush=True)
    (output / "samples.json").write_text(json.dumps(manifest, indent=2) + "\n")


def mp3(file, waveform, rate):
    import soundfile as sf

    wav = file.with_suffix(".wav")
    sf.write(wav, waveform, rate, subtype="PCM_16")
    subprocess.run([
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(wav),
        "-ar", "24000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", str(file),
    ], check=True)
    wav.unlink()


def pack(args, output):
    reference_manifest = json.loads((args.samples / "samples.json").read_text())
    profile = reference_manifest["profiles"][args.voice]
    reference = args.samples / f"{args.voice}.wav"
    if sha256(reference) != profile["sha256"]:
        raise ValueError(f"{reference} does not match the sample prepared for review")

    model, torch = load_model(args.model, args.device)
    torch.manual_seed(args.seed)
    prompt = model.create_voice_clone_prompt(
        ref_audio=str(reference), ref_text=reference_manifest["reference_text"],
    )
    names = [Path(card).stem for card in json.loads((ROOT / "Cards/cards.json").read_text())]
    for offset in range(0, len(names), args.batch_size):
        batch = names[offset:offset + args.batch_size]
        waves, rate = model.generate_voice_clone(
            text=[f"¡{SPOKEN_NAMES.get(name, name)}!" for name in batch],
            language="Spanish", voice_clone_prompt=prompt, **GENERATION,
        )
        for name, waveform in zip(batch, waves, strict=True):
            mp3(output / f"{name}.mp3", waveform, rate)
        print(f"{args.voice}: {offset + len(batch)}/{len(names)} card calls", flush=True)

    import soundfile as sf

    wave, rate = sf.read(reference)
    mp3(output / "preview.mp3", wave, rate)
    provenance = {
        **settings(args), "voice": args.voice, "seed": args.seed, "batch_size": args.batch_size,
        "reference_settings": {**reference_manifest, "profiles": {args.voice: profile}},
        "preview_source": reference.name,
        "mp3": {"sample_rate": 24000, "channels": 1, "bitrate_kbps": 64},
    }
    (output / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("samples", "pack"):
        subcommand = commands.add_parser(command)
        subcommand.add_argument("--model", type=model_path, required=True)
        subcommand.add_argument("--revision", required=True, help="Exact revision of the local checkpoint")
        subcommand.add_argument("--output", type=Path, required=True)
        subcommand.add_argument("--device", default="cuda:0")
        subcommand.add_argument("--seed", type=int, default=2602 if command == "samples" else 2601)
        if command == "pack":
            subcommand.add_argument("--voice", required=True, choices=PROFILES)
            subcommand.add_argument("--samples", required=True, type=Path, help="Reviewed VoiceDesign WAV directory")
            subcommand.add_argument("--batch-size", type=int, default=4)
    args = parser.parse_args()
    if args.command == "pack" and args.batch_size < 1:
        parser.error("--batch-size must be positive")
    if args.output.exists():
        parser.error(f"Output already exists: {args.output}")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as working:
        output = Path(working) / "output"
        output.mkdir()
        (samples if args.command == "samples" else pack)(args, output)
        output.rename(args.output)


if __name__ == "__main__":
    main()
