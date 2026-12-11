# References and third-party acknowledgements

## Papers

1. B. Kerbl, G. Kopanas, T. Leimkühler, G. Drettakis. **3D Gaussian Splatting for Real-Time Radiance Field Rendering.** *ACM Transactions on Graphics (SIGGRAPH)* 42(4), 2023. <https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/>. This is the scene representation used for the model.
2. J. L. Schönberger, J.-M. Frahm. **Structure-from-Motion Revisited.** *CVPR* 2016. This is the incremental SfM algorithm in COLMAP, which we use for camera poses and the initial sparse points.
3. C. Ruan, Y. Wang, T. Guan, B. Zhang, L. Ju. **IndoorGS: Geometric Cues Guided Gaussian Splatting for Indoor Scene Reconstruction.** *CVPR* 2025. <https://cvpr.thecvf.com/virtual/2025/poster/33248>. It motivates our capture rules for textureless walls and the future use of line and plane priors (roadmap).
4. S. Wang, V. Leroy, Y. Cabon, B. Chidlovskii, J. Revaud. **DUSt3R: Geometric 3D Vision Made Easy.** *CVPR* 2024. We evaluated it as a pose-free alternative to COLMAP for sparse or low-texture captures (see `docs/alternatives.md`).
5. V. Ye, R. Li, J. Kerr, M. Turkulainen, B. Yi, Z. Pan, O. Seiskari, J. Ye, J. Hu, M. Tancik, A. Kanazawa. **gsplat: An Open-Source Library for Gaussian Splatting.** *JMLR* 26, 2025. This is the rasteriser behind Splatfacto.
6. M. Tancik et al. **Nerfstudio: A Modular Framework for Neural Radiance Field Development.** *SIGGRAPH Conference Proceedings* 2023.

## Software

Every library and tool used for the submitted model and web app allows commercial use under
its licence. The one service with a non-commercial condition is the free Vercel Hobby hosting
plan; the table says what a commercial deployment would use instead.

| Tool | Version used | Role | Licence | Commercial use | Source |
|---|---|---|---|---|---|
| COLMAP | 4.2.1 CUDA build (laptop); Ubuntu apt build on Colab in Round 1 | SfM camera poses | BSD-3-Clause | Yes | <https://github.com/colmap/colmap> |
| nerfstudio | 1.1.5 | `ns-process-data`, `ns-train splatfacto`, `ns-export` | Apache-2.0 | Yes | <https://github.com/nerfstudio-project/nerfstudio> |
| gsplat | 1.4.0 (pinned by nerfstudio) | CUDA Gaussian rasterisation | Apache-2.0 | Yes | <https://github.com/nerfstudio-project/gsplat> |
| PyTorch | 2.7.1 + CUDA 12.8 | Training backend | BSD-3-Clause | Yes | <https://pytorch.org> |
| OWLv2 (google/owlv2-base-patch16-ensemble) | checkpoint from Hugging Face, run with transformers 4.46.3 | Open-vocabulary object detection for automatic place suggestions (`scripts/detect_pois.py`) | Apache-2.0 (model and transformers) | Yes | <https://huggingface.co/google/owlv2-base-patch16-ensemble> |
| NVIDIA CUDA Toolkit | 12.8 | Compiling gsplat kernels | NVIDIA CUDA EULA | Yes (free to use; redistribution rules do not apply because we do not ship it) | <https://developer.nvidia.com/cuda-toolkit> |
| Spark | 2.3.1 | WebGL2 Gaussian-splat renderer for three.js | MIT | Yes | <https://github.com/sparkjsdev/spark> |
| three.js | 0.186.1 | 3D engine, camera, render loop | MIT | Yes | <https://threejs.org> |
| splat-transform | 3.10.1 | PLY to SPZ compression, NaN filtering | MIT | Yes | <https://github.com/playcanvas/splat-transform> |
| Vite | 8.3.4 | Dev server and static build | MIT | Yes | <https://vitejs.dev> |
| Lenis | 1.3.29 | Smooth scrolling of the front-page gallery | MIT | Yes | <https://github.com/darkroomengineering/lenis> |
| imageio-ffmpeg | 0.6.0 (bundles FFmpeg 7.1) | Frame decoding | BSD-2-Clause wrapper; FFmpeg binary LGPL/GPL | Yes (we run the binary and do not redistribute it) | <https://github.com/imageio/imageio-ffmpeg> |
| NumPy, Pillow | 2.5.3, 12.3.0 | Image metrics | BSD-3 / MIT-CMU | Yes | |
| Inter, Instrument Serif, JetBrains Mono | Google Fonts | UI typography | SIL OFL 1.1 | Yes | <https://fonts.google.com> |
| Node.js, Python | 24, 3.10 / 3.12 | Runtimes | MIT, PSF | Yes | |
| Vercel | Hobby plan | Static hosting of the web app | Vercel terms of service | The free Hobby plan is for non-commercial use. A commercial deployment would move to the Pro plan or any static host; the app needs no server | <https://vercel.com> |
| GitHub | n/a | Code hosting | GitHub terms of service | Yes | <https://github.com> |

Considered but **not used** for the submitted model:

| Tool | Why it is listed | Licence |
|---|---|---|
| SuperSplat | Optional manual floater cleanup; not applied to the published model | MIT |
| DUSt3R / MASt3R | Documented fallback for pose estimation (`docs/alternatives.md`); never run. Its licence is non-commercial, so it could not be used in a submission anyway | CC BY-NC-SA 4.0 |
| Original INRIA gaussian-splatting code | Not used; we train with gsplat (Apache-2.0) because the INRIA code is non-commercial | Inria/MPII non-commercial licence |
| Meshroom (AliceVision) | Considered as a mesh-based alternative pipeline | MPL-2.0 |
| React Bits | Studied for motion ideas (split-text reveals, spotlight cards, magnetic buttons). No code copied or ported: the project is not React, and its licence forbids redistributing the components or ported versions of them. Our effects are written from scratch in `app/gallery.js` and `app/fx.js` | MIT + Commons Clause |

No third-party code is copied into this repository; dependencies are installed from npm and PyPI.
