# Correo de acceso a Mis pedidos

La función Edge `store-account` envía un solo correo al solicitar un código. El uso de SMTP para el acceso de compradores es independiente del correo de Auth del personal. Activar una tienda requiere una comprobación de entrega en pruebas. La compra como invitado sigue disponible si falla el envío.

## Configuración privada

Guardá los valores solo en los secretos del servidor Edge. Evitá copiarlos al repositorio, al frontend, a diagnósticos o a comandos con argumentos visibles. Conservá el mismo `RATE_LIMIT_HASH_SECRET` entre instancias. Configurá un [remitente autenticado y activo](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email).

| Variable | Uso |
| --- | --- |
| `BREVO_SENDER_EMAIL` | Remitente obligatorio para ambos transportes. |
| `BREVO_SENDER_NAME` | Nombre opcional. El valor predeterminado es Mozzi. |
| `BREVO_SMTP_USER` y `BREVO_SMTP_PASS` | Usuario y clave SMTP del relay. Se necesitan ambos para SMTP. |
| `BREVO_API_KEY` | Clave REST alternativa, solo si faltan ambas variables SMTP. |

La presencia de cualquiera de las variables SMTP selecciona exclusivamente SMTP, incluso si hay una clave REST. Una configuración incompleta, una respuesta incierta o un error de certificado interrumpen el envío. Para volver a REST eliminá ambas variables SMTP del entorno y configurá la clave de API. Evitá configurar valores vacíos.

El transporte usa [Brevo SMTP](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP) en `smtp-relay.brevo.com` por el [puerto 465](https://help.brevo.com/hc/en-us/articles/10905415650322-Which-SMTP-port-should-I-use-Port-587-465-or-2525), con TLS implícito desde la conexión, mínimo TLS 1.2, validación del certificado y autenticación obligatoria. El servidor necesita salida a ese destino. Comprobá la conectividad desde el entorno de prueba. Las [restricciones del servicio alojado](https://supabase.com/docs/guides/functions/limits) pueden diferir de las del servidor propio.

## Privacidad

Antes del primer envío real, seleccioná **Never store previews** para el remitente en la [retención de registros y vistas previas de Brevo](https://help.brevo.com/hc/en-us/articles/4415743225746-Configure-a-custom-retention-period-for-your-transactional-logs-and-email-previews). El cambio aplica a mensajes futuros. Los registros de entrega del proveedor pueden contener el destinatario y otros metadatos. Brevo permite elegir una retención de 1 a 24 meses y puede conservar los registros indefinidamente sin una regla. Revisá también las exportaciones y los webhooks habilitados.

El código solo figura en el cuerpo. El cliente SMTP tiene desactivada la depuración y la función descarta los errores externos antes de devolver el fallo genérico. Evitá registrar cuerpos, destinatarios, cabeceras de autenticación o respuestas del relay en el proxy y la plataforma. Se omiten `X-Mailin-Tag` y `X-Mailin-custom`, que pueden añadir datos de seguimiento a [eventos y exportaciones](https://developers.brevo.com/docs/bulk-fetch-all-your-transactional-activity). [X-Sib-Sandbox con valor drop](https://developers.brevo.com/docs/using-sandbox-mode) sirve para validar la solicitud API sin entrega y no protege el contenido de un envío real.

## Empaquetado y prueba

El empaquetador autoalojado requiere Node y Deno con soporte para `deno bundle`. Se probó con Deno 2.9.9. Si Deno está fuera del PATH, indicá su ejecutable con `DENO_BIN`. No hacen falta credenciales de correo para compilar ni para correr las pruebas automáticas.

1. Desde `supabase/functions`, ejecutar `deno fmt --check`, `deno lint`, `deno task check` y `deno task test`. El registro npm debe estar disponible en la máquina de compilación o en caché. Nodemailer 11.1.0 se fija mediante la versión exacta y la suma de integridad en `deno.lock`. Renovar la revisión de dependencias al actualizar.
2. Desde la raíz, ejecutar `node scripts/self-host/package-edge-functions.mjs <directorio-nuevo>`. El script compila solo `store-account` con el lockfile congelado y comprueba que el grafo se resuelva sin npm ni imports remotos. Conservar juntos `store-account/index.ts` y `store-account/handler.js`. Si la compilación falla, descartar el paquete incompleto.
3. En el Edge Runtime concreto de pruebas, verificar arranque en frío, remitente, cuota y una única entrega en casilla autorizada. Confirmar que el código funciona una sola vez, que vence a los diez minutos y que un fallo de envío permite seguir como invitado. Una aceptación SMTP o HTTP por sí sola no demuestra recepción. Probar una tienda habilitada y otra apagada.

La comprobación local del paquete usó Deno, caché vacía y un relay simulado en la interfaz de loopback. El certificado no confiable detuvo la conexión antes de la autenticación. Con un certificado de ensayo confiable hubo una sola entrega sintética sin reintento REST. En un segundo ensayo con el paquete en Edge Runtime v1.77.9 aislado, se recibió y verificó un código real en una casilla autorizada con la persistencia simulada. La recepción no permite inferir el saldo del plan ni la configuración de retención de Brevo.
