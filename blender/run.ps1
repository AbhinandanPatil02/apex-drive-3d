# Runs a Blender asset script with all Blender caches/temp/config redirected to D:.
#   Visible (default): opens the Blender window, runs the script, and leaves it open so you can watch/inspect.
#   Headless:          .\blender\run.ps1 -Script build_all.py -Headless
# Extra args after the script name are passed to the Python script (after "--").
param(
    [Parameter(Mandatory = $true)][string]$Script,
    [switch]$Headless,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ScriptArgs
)

$ErrorActionPreference = 'Stop'
$Blender = 'D:\Blender\blender.exe'
$Root = Split-Path -Parent $PSScriptRoot          # project root
$ScriptPath = Join-Path $PSScriptRoot "scripts\$Script"
if (-not (Test-Path $ScriptPath)) { throw "Script not found: $ScriptPath" }

# Keep everything Blender writes off C:
$env:BLENDER_USER_RESOURCES = 'D:\dev-cache\blender'
$env:TEMP = 'D:\dev-cache\tmp'
$env:TMP  = 'D:\dev-cache\tmp'
$env:APEX_ROOT = $Root

$argsList = @('--factory-startup')
if ($Headless) { $argsList += '--background' }
$argsList += @('--python', $ScriptPath, '--')
if ($ScriptArgs) { $argsList += $ScriptArgs }

if ($Headless) {
    & $Blender @argsList
    exit $LASTEXITCODE
} else {
    # Non-blocking: the window stays open for you; the script saves its outputs itself.
    Start-Process -FilePath $Blender -ArgumentList $argsList -WorkingDirectory $Root
}
