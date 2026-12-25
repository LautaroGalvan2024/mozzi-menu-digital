# Mis pedidos, habituales y recompra

Ver [Mi lista de reposición](reposicion.md) para la activación, uso y controles de la lista semanal.

Esta primera entrega de Mozzi Comercio se limita a la tienda `/t/:slug`. La opción empieza **deshabilitada** para todos los comercios, incluidos los nuevos. La compra como invitado sigue disponible. El menú de restaurante, el piloto de recompra temporal, el plazo de WhatsApp, los puntos y los filtros de reportes quedan independientes.

## Cómo probarlo

1. En un comercio ficticio publicado, entrá como administrador a **Tienda online → Publicación y pedidos → Mis pedidos**. Elegí **Habilitar Mis pedidos**. Dejá un segundo comercio publicado con la opción apagada. El control funciona también sin gestión de stock.
2. Comprá como invitado. Desde la confirmación, tocá **Guardar este pedido para la próxima**. El plazo es de 30 minutos desde la creación del pedido. Se necesita el comprobante de esa compra y [verificar tu correo](acceso-correo.png) con un [código de un solo uso](codigo-correo.png). El correo identifica la cuenta dentro de esa tienda. El teléfono de WhatsApp sigue editable y solo sirve para el pedido. Pedir otro código o recuperar el comprobante no reinicia el plazo. Solo se pide completar el perfil si faltan datos.
3. Abrí **Mis pedidos**. Guardá varias listas con nombre o crealas desde cero. Podés editar cantidades, cambiar productos y eliminar listas. Cada edición modifica únicamente la lista elegida. En el historial solo aparecen pedidos vinculados a tu cuenta en esa tienda.
4. Con productos en el carrito, elegí **Volver a pedir** desde el historial o un habitual. Revisá el precio actual, las promociones, los descuentos por cantidad, las opciones disponibles y los faltantes. Si cambia la combinación antes de confirmar, la tienda muestra otra revisión. **Combinar con mi carrito** conserva los productos anteriores. Se verifica el total combinado contra el máximo de unidades vigente de la tienda. La revisión nunca envía un pedido.
5. Si ya ingresaste, el pedido se guarda al generarse. Podés elegir **Comprar como invitado** antes de confirmar. Si la sesión vence, podés volver a entrar con tu correo sin perder el carrito. El acceso de comprador es independiente del acceso del equipo al panel.

## Evidencia local del 13 de diciembre de 2026

Se usaron dos tiendas ficticias sin control de stock, PostgreSQL 17, PostgREST, funciones Edge ejecutadas en Deno y la interfaz de la rama en Chromium con pantalla emulada de 375 × 812. Se simuló la API de Brevo con una bandeja en memoria. El código lo generó y verificó el backend de la rama. Se bloquearon las conexiones externas del navegador. No hubo envíos de correo, mensajes de WhatsApp ni pagos reales.

| Recorrido | Resultado observado |
| --- | --- |
| [Mercado del Sur con la opción apagada](apagada-generado.png) | La ruta de historial volvió a la tienda. Se generó el pedido invitado con las acciones de WhatsApp y sin ofrecer una cuenta. |
| [Almacén del Centro como invitado](invitado.png) | La confirmación ofreció guardar esa compra. Se rechazó un código incorrecto. Tras verificar el correo de prueba y confirmar los datos reutilizados, [quedó guardada](guardado.png). |
| [Habitual con el carrito ocupado](recompra.png) | El cliente editó el habitual a dos paquetes de arroz. La revisión conservó la yerba por $3.100 y mostró el nuevo subtotal de $7.900. |
| [Cambio de precio antes de confirmar](revalidada.png) | El arroz volvió a cambiar de precio. El total se actualizó a $8.100 y se pidió otra confirmación. El carrito mantuvo un solo producto hasta aceptarla. |
| [Vencimiento de sesión](sesion-vencida.png) y [retorno](retorno.png) | El cliente volvió con el mismo correo de prueba. Seguían el carrito con un producto, el habitual y las dos compras. La segunda se guardó automáticamente aunque se indicó un teléfono de contacto distinto. |

Se simuló una semana de antigüedad en la base y se eliminó el comprobante temporal. La cuenta conservó el acceso a esa compra y pudo volver a pedir. La regresión automatizada cubre aislamiento entre compradores y comercios, permisos, vencimiento, reintentos de compra, checkout por WhatsApp y pago online simulado. Se verificó también que dos altas simultáneas del mismo habitual con la misma clave de reintento devuelven éxito y crean una sola fila.

### Resultados en esta rama

| Control | Resultado |
| --- | --- |
| Vitest y pruebas operativas | 719 pruebas de la aplicación y 14 de operación aprobadas. |
| Deno y PostgreSQL | 139 pruebas de funciones y 1.865 aserciones pgTAP en 42 suites aprobadas. |
| Playwright | 41 pruebas de tienda, cuenta, recompra, publicación y checkout aprobadas tras el cambio a correo. |
| Compilación y presupuesto inicial | TypeScript, Vite, lint y controles estáticos aprobados. JavaScript inicial de la tienda de 178,6 KiB comprimidos sobre un límite de 180 KiB. |
| Rendimiento móvil | Una medición de carga del contenido principal de la tienda dio 2,68 s frente al objetivo de 2,5 s. Dos repeticiones seguidas de menú y tienda pasaron los cuatro controles sin cambiar los límites. Conviene volver a medir en el teléfono del piloto. |

La prueba integrada creó tres pedidos en la tienda activa con dos teléfonos de contacto. Solo dos quedaron vinculados al correo verificado. Un pedido anterior con el mismo teléfono siguió sin vincularse. En la tienda apagada se creó un pedido y no se vinculó ninguno.

### Pruebas reproducibles

Con las dependencias del proyecto instaladas, ejecutá desde la raíz en el entorno local de pruebas. Para Playwright, dejá sin definir `E2E_BASE_URL` y `E2E_LIVE`.

```sh
npm run lint
npm run test -- --maxWorkers=2
npm run test:ops
npm run test:e2e -- e2e/store-account-habits.spec.ts e2e/store-repeat-order.spec.ts e2e/store-commerce.spec.ts e2e/checkout-confirmation.spec.ts e2e/catalog-stock-store.spec.ts --workers=1
npm run build
npm run budget:check
npm run test:performance
npm run security:check
```

En `supabase/functions` ejecutá `deno task check`, `deno task test`, `deno lint` y `deno fmt --check`. Para PostgreSQL, usá una base local descartable con pgTAP y las migraciones de la rama. Desde la raíz ejecutá `node scripts/database/local-test-run.mjs --database=NOMBRE_LOCAL`. La [suite de cuentas](../../supabase/tests/042_store_customer_accounts.sql) crea sus datos dentro de una transacción.

## Preparación de la salida

1. En un entorno aislado, aplicar [la migración](../../supabase/migrations/20261213232012_store_customer_accounts.sql) después de las anteriores. Agrega tablas privadas y una opción con valor inicial falso. La vinculación del pedido usa la misma transacción que la compra. No importa pedidos anteriores por coincidencia de teléfono ni correo.
2. Configurar en el servidor Edge un [transporte de correo de Brevo](correo-transaccional.md) y un remitente verificado. Para SMTP usar `BREVO_SMTP_USER` y `BREVO_SMTP_PASS` junto con `BREVO_SENDER_EMAIL`. REST usa `BREVO_API_KEY` cuando ambas variables SMTP están ausentes. Antes del primer envío, desactivar en Brevo las vistas previas para ese remitente. Mantener los orígenes autorizados y `RATE_LIMIT_HASH_SECRET` en el servidor.
3. Desplegar en pruebas `store-account`, `create-order` y `create-payment` con sus dependencias compartidas y la configuración de la rama. Después publicar el frontend de pruebas. El nuevo endpoint usa la sesión de comprador y valida la tienda en el servidor. Los permisos del personal se comprueban aparte en la base.
4. Activar una sola tienda ficticia y repetir el recorrido de arriba **en un teléfono físico**. Comprobar recepción del correo en una casilla de prueba autorizada, código incorrecto, reenvío al minuto, vuelta desde WhatsApp sin enviarlo, guardado dentro de los 30 minutos, retorno al historial, carrito ocupado y compra como invitado. Verificar la segunda tienda apagada y probar pago online con credenciales de prueba. Registrar resultados antes de solicitar el visto bueno de producción.
5. Para salir después de la aprobación, repetir el orden de despliegue con las opciones apagadas. Cada administrador decide cuándo habilitar su tienda. **Deshabilitar Mis pedidos** revoca las sesiones y códigos de la tienda y apaga también la reposición. El historial, los habituales y las listas se conservan. Volver a habilitar Mis pedidos requiere que cada cliente ingrese nuevamente. La reposición sigue apagada hasta que el administrador la habilite de manera explícita. Apagar únicamente la reposición mantiene operativas las cuentas. Los cambios quedan auditados. Si hace falta revertir el frontend, desactivar primero la función y mantener los datos.

**Alcance de la validación.** En el ensayo aislado con Edge Runtime se verificaron la entrega en una casilla de prueba por Brevo SMTP y el código contra una respuesta de base simulada. La prueba móvil automatizada usa un navegador con pantalla emulada. La sesión queda en la pestaña y el servidor la limita a 30 días. Al cerrar la pestaña puede ser necesario verificar de nuevo el correo. La base almacena el hash del token.

### Envíos y límites

La verificación y la creación de la sesión se hacen en la misma transacción. Los rechazos por código incorrecto conservan el conteo de intentos. Para aplicar los límites de cuenta, el proxy de entrada debe sobrescribir `X-Real-IP` con la dirección de origen y bloquear el acceso directo a la función. Si falta una IP válida, las solicitudes comparten la cuota `unavailable`.

Cada cuenta permite hasta diez habituales por comercio. La lista de reposición es independiente y admite hasta 100 configuraciones de 1 a 900 unidades. Al guardar un habitual o confirmar una compra rige el [máximo total de unidades por comercio](../carrito-unidades.md).

El código dura diez minutos, admite cinco intentos y se consume una sola vez. El servidor guarda una firma HMAC vinculada a la tienda, el correo y el propósito del código. El código solo se incluye en el cuerpo del correo, fuera del asunto y de los registros de Mozzi. El servidor permite un envío por minuto y hasta cinco por hora por dirección, además de veinte por IP y hora. Al verificar, se admiten diez intentos por correo y sesenta por IP en diez minutos.

La entrega de prueba usa un remitente Mozzi del dominio `mozzi-app.com`. Verificar plan, autenticación del dominio y saldo efectivo al abrir la funcionalidad a compradores. El [límite del plan gratuito](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) es de 300 correos al día para toda la cuenta. Otros envíos consumen el mismo cupo. Al agotarlo pueden quedar correos en cola y llegar con el código vencido. El límite interno del piloto es de 250 solicitudes de envío por ventana de 24 horas entre todas las tiendas, contadas desde la primera. Este límite incluye intentos que el proveedor rechace. Una respuesta aceptada por [la API transaccional](https://developers.brevo.com/reference/send-transac-email) no confirma recepción. El checkout invitado sigue disponible si falla el envío.
