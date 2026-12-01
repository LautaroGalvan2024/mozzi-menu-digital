# Auditoría de precios y promociones · 1 de diciembre de 2026

## Reclamo del 30 de noviembre

Se reprodujo una pérdida de precio sobre el código de producción anterior, `50849b2`, en PostgreSQL 17 con un SKU ficticio. Dos administradores abrieron la misma ficha a 1.000 centavos. El primero guardó 1.500 y una lectura SQL independiente confirmó 1.500. El segundo guardó una descripción desde la ficha anterior. La RPC respondió con éxito y el producto volvió a 1.000. El editor enviaba el producto completo y la escritura carecía de una condición sobre la versión leída.

En producción, el 30 de noviembre quedaron registrados 17 guardados de fichas entre las 14:03 y las 19:31, hora argentina. No hubo lotes en el registro de importación ese día. Las publicaciones de las 20:13 y 20:55 correspondieron al enlace para compartir el catálogo y a la habilitación de revistas. La primera fue un cambio de aplicación. La única escritura de datos de la migración de revistas fue sobre `private.stage_one_features`. El historial de fichas guardaba origen y cantidades de grupos y opciones. Al faltar el detalle de precios y una referencia del cliente al SKU o al intento, la causa del incidente puntual permanece indeterminada.

| Hallazgo reproducible | Impacto y corrección |
| --- | --- |
| Una segunda ficha completa podía restaurar un precio anterior | Prioridad alta. PostgreSQL compara la revisión inicial bajo bloqueo. Los cambios a grupos, opciones y packs también avanzan esa revisión. En caso de conflicto se conserva el borrador y se pueden comparar las ediciones. |
| La interfaz podía anunciar guardado con una respuesta incompleta y algunas acciones rápidas aceptaban cero filas | El editor valida el producto, código, importes, revisión e identidad del recibo. Los cambios rápidos y la baja verifican la fila afectada. Un resultado incierto se puede consultar antes de reintentar. |
| Editar otro campo podía truncar segundos de una vigencia | El editor conserva los instantes originales cuando esas fechas siguen iguales. Las fechas editadas se interpretan en la zona del comercio. |
| El listado podía presentar una promoción futura o vencida como precio actual | La administración y los recorridos públicos evalúan los límites de vigencia. El carrito reconcilia las líneas y avisa si cambia el precio. |
| Una importación podía enviar precios de una planilla vieja al actualizar otras columnas | Los productos existentes conservan por defecto su base, promoción e importes de adicionales existentes. El reemplazo requiere elegir los precios de la planilla. El servidor comprueba identidad y revisión y revierte todo el lote ante un conflicto. |
| Una respuesta perdida durante un rechazo de importación podía dejar el lote pendiente | El servidor guarda el rechazo definitivo y la identidad de su reemplazo. Al volver, el mismo usuario puede recuperar el motivo, revisar los datos vigentes y enviar un nuevo intento. |
| Un ajuste de pago con un carrito extremo admitido podía desbordar el entero intermedio | El cálculo en PostgreSQL amplía la multiplicación intermedia. La prueba confirma el total exacto del pedido y su conservación después de editar el catálogo. |

### Dónde comprobar cada recorrido

| Recorrido | Cómo reproducir en una base de prueba | Código o prueba |
| --- | --- | --- |
| Edición individual | Abrir el mismo SKU en dos sesiones. Guardar un precio en la primera y una descripción en la segunda. Recargar y comparar con SQL. Repetir interrumpiendo la respuesta del primer guardado. | [Editor](../src/features/catalog/ProductEditorPage.tsx) y [pruebas de conflictos y recibos](../supabase/tests/035_catalog_price_integrity.sql) |
| Acciones rápidas | Intentar publicar o dar de baja un producto que la otra sesión ya eliminó. Revisar la respuesta de la pantalla. | [Listado de productos](../src/features/catalog/ProductsPage.tsx) |
| Importación | Revisar una planilla anterior con una base, oferta y adicional distintos. Importarla en el modo predeterminado. Repetir con sustitución explícita y modificar el SKU después de la revisión. | [Pantalla de importación](../src/features/catalog/ImportProductsPage.tsx) y [pruebas del importador](../supabase/tests/012_catalog_sku_import_idempotency.sql) |
| Operación masiva | Elegir todos los resultados filtrados, excluir un SKU en otra página, confirmar un porcentaje y repetir el envío con el mismo identificador. Comparar recibo e historial. | [Pruebas de navegador](../e2e/bulk-prices.spec.ts) y [escritura transaccional](../supabase/migrations/20261201195608_catalog_price_integrity.sql) |
| Tienda, carrito y pedido | Agregar un producto en oferta, atravesar el límite de vigencia, revisar el total y confirmar un pedido ficticio. Editar el catálogo y volver a consultar las líneas y el total histórico. | [Carrito](../src/features/cart/CartProvider.tsx), [confirmación](../src/features/checkout/CheckoutPage.tsx) y [pruebas de importes](../supabase/tests/035_catalog_price_integrity.sql) |

## Cómo actualizar un precio o una lista

En **Catálogo → Productos → Editar**, modificá el importe y elegí **Guardar producto**. La confirmación muestra el SKU y el precio base que devolvió el servidor. Si aparece **Revisar versión vigente**, compará los cambios. Si hay un envío pendiente, **Consultar resultado** recupera el comprobante. Después de un corte de red también se puede reintentar con la misma identidad.

Una ficha que quedó abierta en la versión anterior puede recibir un conflicto al guardar después de la publicación. En ese caso, copiá los cambios pendientes, volvé a abrir el producto y revisá el precio vigente antes de guardar.

1. En **Catálogo → Productos → Actualizar precios**, buscá por nombre o SKU y aplicá los filtros. Podés marcar artículos, seleccionar la página o seleccionar todos los resultados. Cambiar un filtro limpia la selección y se informa cuántos quedaron elegidos.
2. Elegí **qué precio** cambiar. Se puede modificar el habitual, la promoción, la tarifa unitaria desde un mínimo mayorista o el total de un pack existente de una cantidad concreta. Indicá un porcentaje, un importe fijo o el valor final según la acción. Para una oferta también podés cambiar su vigencia o quitarla.
3. Elegí **Ver vista previa**. Compará los importes actuales y propuestos y revisá las filas con problemas. Un SKU que carece del pack o del mínimo elegido se puede excluir. Confirmá con **Aplicar cambios**. El comprobante informa los actualizados y los que ya tenían el valor solicitado. Si otra persona cambió un SKU desde la revisión, la operación completa se detiene y se puede volver a revisar.

La selección se congela por ID de SKU. El servidor firma con HMAC el comercio, el actor, los IDs, las versiones y la acción revisada. Valida permisos y alcance y escribe un lote de hasta 5.000 SKU en una transacción. El mismo identificador y contenido recuperan el comprobante, incluso si la primera respuesta se pierde. El filtro, el orden de ofertas y la imagen de una tarjeta son independientes del precio. La edición de una variante corresponde a su SKU.

## Qué cobra el comprador

| Regla existente | Comportamiento |
| --- | --- |
| Precio habitual y promocional | Se almacenan centavos enteros. La promoción vigente sustituye al precio habitual de una unidad. Cambiar la base conserva el importe fijo de la promoción. Se rechaza una promoción superior a la base. Cero es un precio explícito. Quitar la promoción restablece la base por unidad. |
| Descuento masivo porcentual | Calcula una vez el precio promocional desde la base y redondea al centavo. Una modificación posterior de la base conserva el valor promocional guardado. Dos descuentos promocionales sobre una unidad no se acumulan. |
| Vigencia | Inicio incluido y fin excluido. Un límite vacío queda abierto. El editor muestra la zona horaria del comercio y PostgreSQL compara instantes. |
| Umbral mayorista | Al alcanzar el mínimo, se aplica a todas las unidades si mejora el precio unitario vigente. La edición masiva de esta tarifa conserva la cantidad mínima. |
| Packs | Con la modalidad de packs se combina el precio unitario vigente con packs activos para obtener el menor subtotal posible. Los adicionales se suman por unidad. La modificación masiva del pack conserva su cantidad y los demás packs. |
| Destacados, familias y orden de ofertas | Destacar cambia la exhibición. La elegibilidad para ofertas sigue las reglas del catálogo y la portada mantiene el orden guardado por el comercio. |
| Confirmación | El backend calcula los importes para el pedido y guarda snapshots de líneas, opciones y totales. Los pedidos ya confirmados mantienen estos valores. El comprador ve el total canónico antes de continuar al medio de pago o compartir el pedido. |

Los importes de catálogo aceptan, por ejemplo, `1.250,50`. La entrada ambigua `1.250` exige aclarar miles o decimales. Los formularios validan límites, negativos y campos obligatorios. La base de datos controla nuevamente el importe resultante. En la importación la comparación incluye la oferta existente que se conservaría si esa columna falta.

## Recuperar una operación aplicada por error

Localizá el identificador en el comprobante. Un administrador de base puede consultar los valores anteriores y posteriores con el comercio y la operación exactos. Parámetros para `psql`:

```sql
select created_at, actor_user_id, entity_type, entity_id, before_data, after_data
from public.audit_logs
where restaurant_id = :'comercio'::uuid
  and metadata->>'operationId' = :'operacion'
  and entity_type in ('product_price','product_bundle_price')
order by created_at, id;
```

El recibo masivo y su alcance están en `private.catalog_price_commands`. Buscá cambios posteriores del mismo SKU y compará el precio y la regla actuales con `after_data`. Si coinciden, restaurá el valor exacto de `before_data` mediante el editor versionado o una nueva edición masiva agrupando importes iguales. En caso de diferencias, revisá el SKU con el comercio. Conservá el identificador de la corrección junto al original. Aplicar el porcentaje inverso puede introducir diferencias por redondeo.

## Evidencia y controles de publicación

- **Edición individual.** Chromium, PostgREST y PostgreSQL 17 en loopback. Se guardó `6.250,50`, se verificaron 625.050 centavos por SQL y se volvió a abrir la ficha. La segunda sesión conservó su descripción después del conflicto HTTP 409. Una sesión pública independiente vio el importe actualizado.
- **Edición masiva.** En escritorio y celular se filtraron 525 de 542 productos ficticios, se excluyó uno en otra página y se comprobaron exactamente 524 cambios. En un ensayo conectado con 529 productos se actualizaron 528. Un reenvío después de perder la respuesta dejó un solo aumento por SKU y exactamente 528 eventos de precio. También se confirmó por SQL el cambio de un umbral de 6 unidades y de un pack de 4, conservando el total de otro pack de 8.
- **Concurrencia y checkout.** Dos conexiones independientes comprobaron las carreras de catálogo, stock, SKU e importación. pgTAP prueba recibos, caducidad, precio cero y límites, precedencia de tarifas, aislamiento por comercio, conflictos, auditoría y que el total histórico sigue intacto. Las pruebas de pago usan datos ficticios.
- **Versión candidata.** Pasaron 652 pruebas de aplicación y más de 1.550 aserciones en 36 suites de PostgreSQL sobre una base reconstruida. También pasaron 48 recorridos de administración, importación y edición masiva en una compilación de producción con datos ficticios. La prueba de rechazo verifica que una consulta posterior recupera el mismo identificador de reemplazo. [Pruebas de importación y adicionales](../supabase/tests/036_import_price_recovery.sql)
- **Producción.** Se tomó un respaldo privado de PostgreSQL antes de publicar. Se comprobó su checksum, se descomprimió el archivo completo y se restauraron temporalmente diez tablas del catálogo y de líneas de pedidos en PostgreSQL aislado. Sus diez huellas SHA-256 coincidieron con producción. El control incluye las filas archivadas, las vigencias, las reglas por cantidad y los adicionales. [Consulta de huellas](../scripts/database/catalog-release-fingerprint.sql)

La recuperación de una publicación se hace corrigiendo la versión o promoviendo un frontend compatible con las revisiones y recibos. Restaurar una copia completa encima de producción descartaría las ediciones legítimas posteriores. Para recuperar datos se ensaya primero sobre una copia aislada y se reconcilia por SKU y operación.
