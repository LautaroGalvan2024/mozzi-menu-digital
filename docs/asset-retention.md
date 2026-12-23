# Cambio de versión con pestañas abiertas

La tienda, el menú y el panel solicitan módulos a medida que se navega. Reemplazar el HTML y retirar de inmediato un módulo con hash puede interrumpir una compra que ya estaba en curso. La revalidación del HTML solo actúa cuando el navegador vuelve a solicitarlo.

## Alcance de la transición

El archivo `build/previous-assets.sha256` identifica los 203 archivos estáticos de la versión `9eab8d5e4ada60e8f7538b2a4ac987ce84433ab8`. Se tomó el inventario de `file`, `css` y `assets` de la salida pública de Vite en `/.vite/manifest.json`. Se guardó cada nombre sin el prefijo `assets/` y el SHA-256 hexadecimal en formato sha256sum de sus bytes descomprimidos. No se agrega código compilado al repositorio.

En un build con `VERCEL_ENV=production`, Vite comprueba los archivos que coinciden por nombre y recupera los faltantes desde el origen público fijo de Mozzi Comercio. Los nombres están limitados a recursos estáticos con hash. No se siguen redirecciones. Un contenido inesperado, una colisión o una descarga fallida detienen el build antes de cambiar el alias. El HTML, el manifiesto y las rutas nuevas se generan exclusivamente desde el código candidato. El navegador no hace solicitudes adicionales para esta compatibilidad.

## Verificación y retiro

1. Antes de promover, confirmar que la versión en producción y el inventario coinciden con los del PR. Si la base cambió, regenerar y revisar los hashes contra la versión que realmente se va a reemplazar.
2. Probar el build local en un directorio de salida aislado con los servicios de prueba. Verificar que los 203 archivos anteriores conservan sus bytes en la salida y que las entradas del nuevo manifiesto resuelven a sus propios archivos.
3. Mantener una pestaña de cada canal en la versión anterior, cambiar de build bajo el mismo origen de prueba y recorrer carrito, checkout y confirmación. Verificar el carrito por comercio y canal antes de enviar y una única solicitud aceptada por el simulador. Repetir con caché fría y red lenta.
4. Si el build no puede leer algún recurso, conservar el despliegue actual y verificar la disponibilidad del origen y los hashes. Evitar reemplazar los valores esperados por los de una respuesta de error.
5. Este inventario cubre una transición. En la próxima publicación revisar cuáles versiones siguen en uso, actualizar la lista con los recursos que se deban conservar y retirar los antiguos cuando ya no haya clientes dependientes. Para un rollback compatible incluir los archivos de la versión saliente en el build de retorno y repetir la prueba. No restaurar la base de datos ni borrar intentos de compra.

Las compilaciones de desarrollo y preview no descargan recursos de producción. El build de producción requiere salida HTTPS al dominio canónico. La retención de módulos no modifica la autorización en el servidor ni la vigencia de intentos, credenciales o comprobantes.
