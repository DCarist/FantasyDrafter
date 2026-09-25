Set-Location $PSScriptRoot
# Check for python, py, or python3 on PATH and run the first available.
# Do not retry other interpreters on runtime errors.
if (Get-Command python -ErrorAction SilentlyContinue) {
    python server.py $args
    exit $LASTEXITCODE
}
if (Get-Command py -ErrorAction SilentlyContinue) {
    py server.py $args
    exit $LASTEXITCODE
}
if (Get-Command python3 -ErrorAction SilentlyContinue) {
    python3 server.py $args
    exit $LASTEXITCODE
}
Write-Error "Python could not be found on your system PATH."
exit 1