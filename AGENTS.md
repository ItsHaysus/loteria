# Repository workflow

- Before starting any new repository work, switch to `master`, fetch `origin`, and fast-forward local `master` to the latest `origin/master`. Do not overwrite or discard a dirty working tree to do this.
- Create a focused work branch only after local `master` is current.
- After implementation, run the relevant checks, stage only the changes within scope, and wait for the user to review and approve the staged diff before committing.
- After the user approves the staged changes, create a scoped commit. Ask for separate confirmation before opening a new pull request against `master`.
- If the branch already has an open pull request, push the commit to that branch after the user approves the staged changes. That approval also authorizes the push.
- After successfully creating or updating a requested pull request, switch the local checkout back to `master` and fast-forward it from `origin/master` when possible.
- Do not push directly to `master` or merge a pull request unless the user explicitly requests it.
- For an explicitly requested PR completion, use the `Complete pull request` GitHub Actions workflow. It validates the open, mergeable PR and passing checks, approves it, merges it with squash, and deletes the head branch.

## Local image generation

Generate images on the CachyOS PC at `192.168.1.123`. From another machine, use `ssh 192.168.1.123` with an account authorized to access the checkout, GPU, and private model files. Use the local shell when already on that PC. Work from `/home/jesus/Documents/repos/loteria` and use `nvidia-smi` to check GPU availability.

Use ComfyUI headlessly for images. The installed Z-Image Turbo weights, Qwen text encoder, and VAE are in `/home/jesus/ComfyUI-Shared/models`. For artwork matching **Dibujado a mano (AI)**, load the private rank-8 Lotería LoRA and include `nardaspicstyle` in the prompt. Keep the LoRA and training data on this PC for Lotería use. Use Ollama on this PC for other model-generated assets.

### Generate Narda-style artwork from the CLI

Edit `prompt` and `seed` in the Bash example. It starts a separate ComfyUI server bound to localhost, runs the workflow locally, and stops the server when the command finishes. Set `LOTERIA_COMFY_PORT` to an unused port if `8191` is already in use.

```bash
(
  set -euo pipefail
  umask 077
  cd /home/jesus/Documents/repos/loteria
  comfy=/home/jesus/ComfyUI-Installs/ComfyUI/ComfyUI
  models=/home/jesus/ComfyUI-Shared/models
  lora=/home/jesus/.local/share/loteria/z-image/output/loteria-nardaspicstyle-r8/loteria-nardaspicstyle-r8.safetensors
  port=${LOTERIA_COMFY_PORT:-8191}
  endpoint="http://127.0.0.1:$port"
  prompt='nardaspicstyle, colored-pencil illustration of a blue ceramic mug, dark hand-drawn outlines, textured paper, centered and unlettered'
  seed=47638900

  test -r "$lora"
  if curl -fsS --max-time 2 "$endpoint/system_stats" >/dev/null 2>&1; then
    printf 'Use an unused port via LOTERIA_COMFY_PORT.\n' >&2
    exit 1
  fi
  run_dir=$(mktemp -d /tmp/loteria-image.XXXXXX)
  mkdir "$run_dir/loras"
  ln -s "$lora" "$run_dir/loras/loteria-nardaspicstyle-r8.safetensors"

  python3 - "$run_dir" "$models" "$prompt" "$seed" <<'PY'
import json
import sys
from pathlib import Path

run_dir = Path(sys.argv[1])
models, prompt, seed = sys.argv[2:]
paths = {
    "base": {"base_path": models, "diffusion_models": "diffusion_models",
             "text_encoders": "text_encoders", "vae": "vae"},
    "loteria": {"loras": str(run_dir / "loras")},
}
(run_dir / "models.yaml").write_text(json.dumps(paths))

def node(class_type, **inputs):
    return {"class_type": class_type, "inputs": inputs}

workflow = {
    "1": node("UNETLoader", unet_name="z_image_turbo_bf16.safetensors", weight_dtype="default"),
    "2": node("LoraLoaderModelOnly", model=["1", 0], lora_name="loteria-nardaspicstyle-r8.safetensors", strength_model=1.05),
    "3": node("ModelSamplingAuraFlow", model=["2", 0], shift=3.0),
    "4": node("CLIPLoader", clip_name="qwen_3_4b.safetensors", type="lumina2", device="default"),
    "5": node("CLIPTextEncode", clip=["4", 0], text=prompt),
    "6": node("CLIPTextEncode", clip=["4", 0], text=""),
    "7": node("EmptySD3LatentImage", width=512, height=704, batch_size=1),
    "8": node("KSampler", model=["3", 0], positive=["5", 0], negative=["6", 0], latent_image=["7", 0],
              seed=int(seed), steps=9, cfg=1.0, sampler_name="res_multistep", scheduler="simple", denoise=1.0),
    "9": node("VAELoader", vae_name="ae.safetensors"),
    "10": node("VAEDecode", samples=["8", 0], vae=["9", 0]),
    "11": node("SaveImage", images=["10", 0], filename_prefix="loteria"),
}
(run_dir / "workflow.json").write_text(json.dumps(workflow))
PY

  "$comfy/.venv/bin/python" "$comfy/main.py" --base-directory "$run_dir" \
    --extra-model-paths-config "$run_dir/models.yaml" --listen 127.0.0.1 --port "$port" \
    --offline --disable-auto-launch --disable-all-custom-nodes > "$run_dir/comfy.log" 2>&1 &
  comfy_pid=$!
  trap 'kill "$comfy_pid" 2>/dev/null || true; wait "$comfy_pid" 2>/dev/null || true' EXIT
  for attempt in {1..30}; do
    if curl -fsS --max-time 2 "$endpoint/system_stats" >/dev/null 2>&1; then break; fi
    if ! kill -0 "$comfy_pid" 2>/dev/null; then break; fi
    sleep 1
  done
  if ! curl -fsS --max-time 2 "$endpoint/system_stats" >/dev/null 2>&1; then
    tail -n 30 "$run_dir/comfy.log" >&2
    exit 1
  fi

  COMFY_LOCAL_URL="$endpoint" uvx --from 'comfy-cli==1.29.0' comfy run \
    --where local --workflow "$run_dir/workflow.json" --wait
  printf 'Rendered PNGs and log are in %s\n' "$run_dir"
)
```

Review the PNGs in `output/` before adding any assets to the checkout. For cards, add the Spanish names and numbers during export, use the exact WebP filenames in `Cards/cards.json`, and place the exports under the selected artwork directory, such as `Cards/narda-ai/`. Run `node tests/check-deck.mjs` after exporting a deck.
