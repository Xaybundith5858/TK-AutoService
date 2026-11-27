# Export the client deck to PDF + one PNG per slide with Microsoft PowerPoint (also proves the file opens in PowerPoint).
#   powershell -ExecutionPolicy Bypass -File tools\docs\deck-export.ps1
# Does not close a PowerPoint window the user already has open.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$pptx = Join-Path $root 'docs\presentations\TK-AutoService-Client.pptx'
$pdf = Join-Path $root 'docs\presentations\TK-AutoService-Client.pdf'
$slides = Join-Path $root 'docs\presentations\slides'
$wasRunning = [bool](Get-Process POWERPNT -ErrorAction SilentlyContinue)
$app = New-Object -ComObject PowerPoint.Application
try {
  # Open(FileName, ReadOnly, Untitled, WithWindow)
  $p = $app.Presentations.Open($pptx, -1, 0, 0)
  $p.SaveAs($pdf, 32)  # ppSaveAsPDF
  if (Test-Path $slides) { Remove-Item -Recurse -Force $slides }
  New-Item -ItemType Directory -Force $slides | Out-Null
  $i = 0
  foreach ($s in $p.Slides) {
    $i++
    $s.Export((Join-Path $slides ('slide-{0:D2}.png' -f $i)), 'PNG', 1920, 1080)
  }
  "slides=$($p.Slides.Count) pdf=$pdf"
  $p.Close()
} finally {
  if (-not $wasRunning) { $app.Quit() }
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) | Out-Null
}
