<#
.SYNOPSIS
  One command from phone video(s) of a venue to a walkable, searchable space in the web app.

.DESCRIPTION
  Stages (each one timed in data\runs\<Id>\venue_metrics.json; resume with -SkipTo):
    frames    sharpest frames from every video (GPU decode when the system ffmpeg has CUDA),
              quality gate, then an even subsample down to -MaxFrames
    colmap    camera poses on the GPU (COLMAP 4.2.1, global mapper; exhaustive matching up to
              900 frames, sequential above)
    train     Splatfacto in WSL2 on the GPU, then PLY export (scripts\wsl\train_venue.sh)
    web       SPZ compression, splat summary, calibration (RANSAC floor levelling, metric scale,
              walk outline, start pose) and the walkable-floor grid
    detect    automatic place suggestions: an open-vocabulary detector (OWLv2) finds doors,
              boards, extinguishers... in the frames, each is placed in 3D by casting its ray
              into the splats and merged across views (scripts\detect_pois.py, WSL GPU)
    register  manifest links, empty places file, cover image and gallery entry (spaces.json)
  Places are then tagged in the browser: npm run dev, open /?space=<Id>&edit.

.EXAMPLE
  .\scripts\venue.ps1 -Video capture\lhc.mp4 -Id lhc -Name "LHC Hall 101" -Kind "Lecture hall"
.EXAMPLE
  .\scripts\venue.ps1 -Video capture\a.mp4,capture\b.mp4 -Id lhc -Name "LHC ground floor" -Iters 15000
.EXAMPLE
  .\scripts\venue.ps1 -Id lhc -Name "LHC Hall 101" -SkipTo web -MetresPerUnit 2.84
#>
[CmdletBinding()]
param(
  [string[]]$Video,
  [Parameter(Mandatory = $true)][string]$Id,
  [Parameter(Mandatory = $true)][string]$Name,
  [string]$Kind = 'Venue',
  [string]$Category,
  [string]$Tagline,
  [string]$Description,
  [double]$Fps = 2,
  [int]$MaxWidth = 1600,
  [int]$MaxFrames = 700,
  [ValidateSet('auto', 'exhaustive', 'sequential')][string]$Matching = 'auto',
  [ValidateSet('global', 'incremental')][string]$Mapper = 'global',
  [int]$Iters = 20000,
  [double]$CameraHeight = 1.3,
  [double]$MetresPerUnit = 0,
  [double]$EyeHeight = 1.55,
  [double]$Margin = 0.6,
  [string]$Distro = 'Ubuntu-22.04',
  [ValidateSet('frames', 'colmap', 'train', 'web', 'detect', 'register')][string]$SkipTo = 'frames',
  [switch]$First,
  [switch]$NoDetect,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
if ($Id -notmatch '^[a-z0-9][a-z0-9-]{0,40}$') { throw "Id must be lowercase letters, digits and '-' (e.g. lhc-101)." }
$stages = @('frames', 'colmap', 'train', 'web', 'detect', 'register')
$startIdx = [array]::IndexOf($stages, $SkipTo)
$Run = Join-Path 'data\runs' $Id
$Images = Join-Path $Run 'images'
$MetricsPath = Join-Path $Run 'venue_metrics.json'
$Ply = Join-Path $Run 'exports\splat.ply'

if ($startIdx -eq 0) {
  if (-not $Video) { throw 'Pass -Video (one or more files), or -SkipTo a later stage.' }
  foreach ($v in $Video) { if (-not (Test-Path $v)) { throw "Video not found: $v" } }
  if ((Test-Path $Images) -and -not $Force) { throw "$Run already has frames. Use another -Id, -SkipTo a later stage, or -Force." }
}
New-Item -ItemType Directory -Force $Run | Out-Null

$metrics = [ordered]@{}
if (Test-Path $MetricsPath) { (Get-Content $MetricsPath -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $metrics[$_.Name] = $_.Value } }
$metrics['id'] = $Id
function Save-Metrics { [IO.File]::WriteAllText((Join-Path (Resolve-Path $Run).Path 'venue_metrics.json'), ($metrics | ConvertTo-Json -Depth 6)) }

# Native tools log to stderr; judge them by exit code only (Windows PowerShell 5.1 would otherwise stop).
function Invoke-Native([string]$what, [scriptblock]$cmd) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $cmd } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)." }
}
function Invoke-Stage([string]$stageName, [scriptblock]$body) {
  if ([array]::IndexOf($stages, $stageName) -lt $startIdx) { Write-Host "== skip $stageName"; return }
  Write-Host "`n== $stageName  $(Get-Date -Format HH:mm:ss)" -ForegroundColor Cyan
  $sw = [Diagnostics.Stopwatch]::StartNew()
  & $body
  $metrics["${stageName}_seconds"] = [math]::Round($sw.Elapsed.TotalSeconds, 1)
  Save-Metrics
  Write-Host ("   {0} done in {1:mm\:ss}" -f $stageName, $sw.Elapsed) -ForegroundColor Green
}
function To-Wsl([string]$path) {
  $full = [IO.Path]::GetFullPath($path)
  '/mnt/' + $full.Substring(0, 1).ToLower() + ($full.Substring(2) -replace '\\', '/')
}

Invoke-Stage 'frames' {
  if (Test-Path $Images) { Remove-Item -Recurse -Force $Images }
  if (Test-Path "${Images}_rejected") { Remove-Item -Recurse -Force "${Images}_rejected" }
  $ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
  $gpu = @()
  if ($ffmpeg) { $gpu = @('--ffmpeg', $ffmpeg, '--hwaccel', 'cuda') }
  $durations = @()
  for ($i = 0; $i -lt $Video.Count; $i++) {
    $prefix = 'v{0}' -f ($i + 1)
    Invoke-Native "frames from $($Video[$i])" { python scripts\extract_frames.py $Video[$i] $Images --fps $Fps --max-width $MaxWidth --append --prefix $prefix @gpu }
    $rep = Get-Content (Join-Path $Run "extract_report_$prefix.json") -Raw | ConvertFrom-Json
    $durations += $rep.video_duration_s
  }
  $metrics['videos'] = @($Video | ForEach-Object { (Resolve-Path $_).Path })
  $metrics['video_seconds'] = [math]::Round(($durations | Measure-Object -Sum).Sum, 1)
  $metrics['frames_extracted'] = (Get-ChildItem $Images -Filter *.jpg).Count
  Invoke-Native 'quality gate' { python scripts\check_images.py $Images --move-rejects --min-frames 40 }
  $kept = @(Get-ChildItem $Images -Filter *.jpg | Sort-Object Name)
  $metrics['frames_passed'] = $kept.Count
  if ($kept.Count -gt $MaxFrames) {
    # Even subsample: COLMAP and training time grow with the frame count, coverage barely does.
    $keep = @{}
    for ($k = 0; $k -lt $MaxFrames; $k++) { $keep[[int][math]::Floor($k * $kept.Count / $MaxFrames)] = $true }
    $extra = Join-Path "${Images}_rejected" 'subsample'
    New-Item -ItemType Directory -Force $extra | Out-Null
    for ($k = 0; $k -lt $kept.Count; $k++) { if (-not $keep.ContainsKey($k)) { Move-Item $kept[$k].FullName $extra } }
  }
  $metrics['frames_used'] = (Get-ChildItem $Images -Filter *.jpg).Count
  Write-Host "   frames: $($metrics.frames_extracted) extracted, $($metrics.frames_passed) passed, $($metrics.frames_used) used"
}

Invoke-Stage 'colmap' {
  $n = (Get-ChildItem $Images -Filter *.jpg).Count
  $match = if ($Matching -ne 'auto') { $Matching } elseif ($n -le 900) { 'exhaustive' } else { 'sequential' }
  & "$PSScriptRoot\colmap_gpu.ps1" -Images $Images -Workspace $Run -Matching $match -Mapper $Mapper | Out-Null  # throws on failure
  $cm = Get-Content (Join-Path $Run 'colmap_gpu_metrics.json') -Raw | ConvertFrom-Json
  if (-not $cm.models -or -not $cm.models[0].registered) { throw 'COLMAP produced no model. Check the frames (blur, blank walls) and capture again where needed.' }
  $best = $cm.models[0]
  $metrics['matching'] = $match
  $metrics['registered'] = $best.registered
  $metrics['registration_ratio'] = $cm.best_ratio
  $metrics['sparse_model'] = (Resolve-Path -Relative $best.path) -replace '^\.\\', ''
  Write-Host "   registered $($best.registered) of $n frames ($([math]::Round(100 * $cm.best_ratio, 1)) %), model $($metrics.sparse_model)"
  if ($cm.best_ratio -lt 0.7) { Write-Warning 'Fewer than 70 % of the frames registered: parts of the venue may be missing. Consider re-capturing the weak area as an extra video.' }
}

Invoke-Stage 'train' {
  $model = ($metrics['sparse_model'] -replace '\\', '/')
  if (-not $model) { throw 'No sparse model recorded; run the colmap stage first.' }
  $sh = To-Wsl "$PSScriptRoot\wsl\train_venue.sh"
  $log = To-Wsl (Join-Path $Run 'train.log')
  Write-Host "   log: $Run\train.log"
  Invoke-Native 'WSL training' { wsl -d $Distro -- bash -c "bash '$sh' '$Id' '$model' $Iters 2>&1 | tee '$log' | grep --line-buffered -E '^\[|Step|it/s|Error|error' ; exit `${PIPESTATUS[0]}" }
  if (-not (Test-Path $Ply)) { throw "Training finished without $Ply; see $Run\train.log." }
  $metrics['iterations'] = $Iters
  $metrics['ply_bytes'] = (Get-Item $Ply).Length
}

Invoke-Stage 'web' {
  $spz = "public\models\$Id.spz"
  $manifest = "public\models\$Id.manifest.json"
  Invoke-Native 'SPZ compression' { npx --yes @playcanvas/splat-transform@3.10.1 $Ply --filter-nan $spz --spz-version 3 -w }
  Invoke-Native 'splat summary' { python scripts\splat_info.py $Ply --up z --json "$Run\splat_info.json" --manifest-out $manifest --model-file "models/$Id.spz" --name $Name }
  $scale = if ($MetresPerUnit -gt 0) { @('--metres-per-unit', $MetresPerUnit) } else { @('--camera-height', $CameraHeight) }
  Invoke-Native 'calibration' {
    python scripts\calibrate_from_poses.py "$Run\outputs\processed\transforms.json" --splat-info "$Run\splat_info.json" `
      --manifest $manifest --out $manifest --margin $Margin --dataparser "$Run\dataparser_transforms.json" `
      --level-floor $Ply --eye-height $EyeHeight @scale
  }
  Invoke-Native 'floor grid' { python scripts\build_navgrid.py $Ply --manifest $manifest --out "public\models\$Id.nav.json" --preview "$Run\nav.png" }
  $metrics['spz_bytes'] = (Get-Item $spz).Length
}

Invoke-Stage 'detect' {
  if ($NoDetect) { Write-Host '   skipped (-NoDetect)'; return }
  $repo = To-Wsl $Root
  $log = To-Wsl (Join-Path $Run 'detect.log')
  Invoke-Native 'place detection' { wsl -d $Distro -- bash -c "cd '$repo' && source ~/namma-training-venv/bin/activate && python scripts/detect_pois.py --run-dir 'data/runs/$Id' --manifest 'public/models/$Id.manifest.json' --out 'public/models/$Id.poi-suggestions.json' 2>&1 | grep -v -i warning | tee '$log' | grep -v 'detected [0-9]'; exit `${PIPESTATUS[0]}" }
  $sg = Get-Content "public\models\$Id.poi-suggestions.json" -Raw | ConvertFrom-Json
  $metrics['suggested_places'] = @($sg.suggestions).Count
}

Invoke-Stage 'register' {
  $vs = [double]$metrics['video_seconds']
  $capture = '{0} phone video{1} · {2} min {3} s' -f @($metrics['videos']).Count, $(if (@($metrics['videos']).Count -gt 1) { 's' } else { '' }), [math]::Floor($vs / 60), [math]::Round($vs % 60)
  $extra = @()
  if ($Category) { $extra += @('--category', $Category) }
  if ($Tagline) { $extra += @('--tagline', $Tagline) }
  if ($Description) { $extra += @('--description', $Description) }
  if ($First) { $extra += '--first' }
  Invoke-Native 'register' { python scripts\register_space.py --id $Id --name $Name --kind $Kind --run-dir $Run --captured (Get-Date -Format yyyy-MM-dd) --capture $capture @extra }
}

$total = 0; foreach ($s in $stages) { if ($metrics["${s}_seconds"]) { $total += [double]$metrics["${s}_seconds"] } }
$metrics['total_seconds'] = [math]::Round($total, 1)
Save-Metrics
Write-Host "`nVenue '$Id' ready in $([math]::Floor($total / 60)) min $([math]::Round($total % 60)) s (stages: $(($stages | ForEach-Object { '{0} {1:N0}s' -f $_, [double]$metrics["${_}_seconds"] }) -join ', '))" -ForegroundColor Green
Write-Host "Next: npm run dev, then tag places at http://localhost:5173/?space=$Id&edit"
