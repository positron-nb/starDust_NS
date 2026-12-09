#!/usr/bin/env bash
# Train one venue in WSL2 on the local GPU and export it back to the repo (called by scripts/venue.ps1).
#   1. copy the QC'd frames and the COLMAP sparse model into the WSL file system (fast I/O),
#   2. convert them with nerfstudio's own converter (colmap_to_json; ns-process-data insists on a
#      COLMAP binary even with --skip-colmap),
#   3. train Splatfacto with the quality options and the memory-mapped image cache,
#   4. export the PLY and copy it, transforms.json, dataparser_transforms.json and config.yml to
#      data/runs/<run>/ in the repo.
# Usage: train_venue.sh <run-id> <sparse-model-dir relative to the repo> <iterations>
# Environment (docs/local_full_training.md): ~/namma-training-venv with nerfstudio 1.1.5, CUDA 12.8.
set -euo pipefail
RUN=${1:?run id}
MODEL_REL=${2:?sparse model dir, relative to the repo}
ITERS=${3:?iterations}
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
W=~/namma-training/$RUN
DEST=$REPO/data/runs/$RUN
export CUDA_HOME=/usr/local/cuda-12.8
export PATH="$CUDA_HOME/bin:$PATH"
export TORCH_CUDA_ARCH_LIST=12.0
export MAX_JOBS=2
export OMP_NUM_THREADS=4
export TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1
source ~/namma-training-venv/bin/activate

stamp() { date -Iseconds; }
echo "[prep] $(stamp) run=$RUN model=$MODEL_REL"
rm -rf "$W"
mkdir -p "$W/processed/images" "$W/processed/colmap/sparse/0"
cp "$DEST/images/"*.jpg "$W/processed/images/"
cp "$REPO/$MODEL_REL/"*.bin "$W/processed/colmap/sparse/0/"
python - "$W/processed" <<'PY'
import json, sys
from pathlib import Path
from nerfstudio.process_data.colmap_utils import colmap_to_json
out = Path(sys.argv[1])
n = colmap_to_json(recon_dir=out / "colmap" / "sparse" / "0", output_dir=out)
print("registered frames in transforms.json:", n, len(json.loads((out / "transforms.json").read_text())["frames"]))
PY

echo "[train] $(stamp) iterations=$ITERS"
cd "$W"
python "$REPO/scripts/train_file_backed.py" splatfacto \
  --data "$W/processed" \
  --output-dir "$W/outputs" \
  --experiment-name "$RUN" --timestamp run \
  --max-num-iterations "$ITERS" --steps-per-save 2000 \
  --steps-per-eval-batch 0 --steps-per-eval-image 0 --steps-per-eval-all-images 0 \
  --vis tensorboard --viewer.quit-on-train-completion True \
  --pipeline.datamanager.cache-images cpu \
  --pipeline.datamanager.cache-images-type uint8 \
  --pipeline.datamanager.images-on-gpu False \
  --pipeline.model.camera-optimizer.mode SO3xR3 \
  --pipeline.model.use-bilateral-grid True \
  --pipeline.model.rasterize-mode antialiased \
  --pipeline.model.use-scale-regularization True \
  nerfstudio-data --downscale-factor 1 --eval-mode all

echo "[export] $(stamp)"
CFG="$W/outputs/$RUN/splatfacto/run/config.yml"
ns-export gaussian-splat --load-config "$CFG" --output-dir "$W/exports"
mkdir -p "$DEST/exports" "$DEST/outputs/processed"
cp "$W/exports/splat.ply" "$DEST/exports/splat.ply"
cp "$CFG" "$DEST/config.yml"
cp "$W/processed/transforms.json" "$DEST/outputs/processed/transforms.json"
cp "$W/outputs/$RUN/splatfacto/run/dataparser_transforms.json" "$DEST/dataparser_transforms.json"
echo "[done] $(stamp) $(stat -c %s "$DEST/exports/splat.ply") bytes"
