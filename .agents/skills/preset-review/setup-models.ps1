# Run from the GenshinTools checkout in PowerShell 7 on Windows x64.
param([string]$Uv = "uv")
$ErrorActionPreference = "Stop"
$runtime = Join-Path $PSScriptRoot "../../../.preset-review/runtime"
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$runtime = (Resolve-Path $runtime).Path
function Get-GuideModelFile([string]$Url, [string]$Name, [string]$Sha256) {
    $path = Join-Path $runtime $Name
    if (Test-Path -LiteralPath $path) {
        if ((Get-FileHash -LiteralPath $path).Hash -ne $Sha256) { throw "Unexpected local file $Name" }
        return
    }
    curl.exe -q -fsSL --max-time 1200 --proto '=https' --proto-redir '=https' $Url -o "$path.partial"
    if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$path.partial").Hash -ne $Sha256) {
        throw "Failed to verify $Name"
    }
    Move-Item -LiteralPath "$path.partial" -Destination $path
}
$vl = "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main"
$asr = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main"
Get-GuideModelFile "$vl/Qwen3VL-4B-Instruct-Q4_K_M.gguf" "Qwen3VL-4B-Instruct-Q4_K_M.gguf" "66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a"
Get-GuideModelFile "$vl/mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf" "mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf" "30ba2c7dd3127a4561b6cba9d13d0f711c91bdb38742e2f56d73c8cb596bd06d"
Get-GuideModelFile "$asr/model.int8.onnx" "model.int8.onnx" "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"
Get-GuideModelFile "$asr/tokens.txt" "tokens.txt" "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"
Get-GuideModelFile "https://github.com/ggml-org/llama.cpp/releases/download/b13791/llama-b13791-bin-win-vulkan-x64.zip" "llama.zip" "8b8e6a763365fbc0a1cbe3d782defa2e6dcc46b00cc744d49846df38b7ef238f"
if (!(Test-Path -LiteralPath "$runtime/llama/llama-server.exe")) {
    Expand-Archive -LiteralPath "$runtime/llama.zip" -DestinationPath "$runtime/llama"
}
$python = Join-Path $runtime "py/Scripts/python.exe"
if (!(Test-Path -LiteralPath $python)) {
    & $Uv venv --python 3.13 "$runtime/py"
    if ($LASTEXITCODE) { throw "Cannot create local Python environment" }
}
& $Uv pip install --python $python numpy==2.6.0 opencv-python-headless==5.1.0.95 sherpa-onnx==2.0.4 imageio-ffmpeg==0.8.2 -r "$PSScriptRoot/bili-requirements.txt"
if ($LASTEXITCODE) { throw "Cannot install guide dependencies" }
