# Servidor estático mínimo para desarrollo local (PowerShell 5.1+, sin Node ni Python).
# Uso:  powershell -ExecutionPolicy Bypass -File .\serve.ps1 [-Port 8080]
param([int]$Port = 8080)

$root = (Resolve-Path $PSScriptRoot).Path
$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8';  '.png' = 'image/png'; '.svg' = 'image/svg+xml'
  '.json' = 'application/json';         '.ico' = 'image/x-icon'; '.md' = 'text/plain; charset=utf-8'
  '.dxf'  = 'application/dxf'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try {
  $listener.Start()
} catch {
  Write-Host "El puerto $Port ya esta en uso. Prueba con otro puerto: .\serve.ps1 -Port $($Port + 1)" -ForegroundColor Yellow
  exit 1
}
Write-Host "CADMapper Libre -> http://localhost:$Port/   (Ctrl+C para detener)"

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
      if ($path.EndsWith('/')) { $path += 'index.html' }
      $full = [IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
      if ($full.StartsWith($root) -and (Test-Path -LiteralPath $full -PathType Leaf)) {
        $bytes = [IO.File]::ReadAllBytes($full)
        $ext = [IO.Path]::GetExtension($full).ToLower()
        $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
        $res.Headers.Add('Cache-Control', 'no-cache')
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $res.StatusCode = 404
        $msg = [Text.Encoding]::UTF8.GetBytes('404 - No encontrado')
        $res.OutputStream.Write($msg, 0, $msg.Length)
      }
    } catch {
      $res.StatusCode = 500
    } finally {
      $res.Close()
    }
  }
} finally {
  $listener.Stop()
}
