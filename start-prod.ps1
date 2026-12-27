# Compila y arranca el gateway en modo producción.
# Doble click (o clic derecho > "Ejecutar con PowerShell") para lanzarlo.
# La ventana se queda abierta mostrando los logs; al cerrarla se detiene el servidor.

$Host.UI.RawUI.WindowTitle = "MCP SSH Gateway - Producción"

# Sitúa el script en la carpeta del proyecto sin importar desde dónde se lance
Set-Location -Path $PSScriptRoot

# Recarga el PATH del registro con las variables ya expandidas (p. ej. %PNPM_HOME%\bin)
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

try {
    Write-Host "==> Compilando y arrancando en modo producción..." -ForegroundColor Cyan
    pnpm run start
}
catch {
    Write-Host "`nOcurrió un error al arrancar el gateway:" -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
}
finally {
    Write-Host "`nEl servidor se ha detenido. Cierra esta ventana para salir." -ForegroundColor Yellow
    Read-Host "Pulsa Enter para cerrar"
}
