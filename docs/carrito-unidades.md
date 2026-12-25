# Capacidad de la tienda online

## Uso

El administrador entra en **Tienda online → Publicación y pedidos → Capacidad del carrito**. Edita **Máximo de unidades por pedido** y elige **Guardar límite**. Se requiere un número entero de 1 a 900. El botón es independiente de la publicación y de Mis pedidos. No hace falta activar cuentas, controlar stock ni ofrecer pagos online.

| Situación | Resultado |
| --- | --- |
| Sin configurar | 100 unidades en total. Se pueden combinar 100 artículos de una unidad. |
| Máximo 900 | Se aceptan 900 de un producto o hasta 900 productos de una unidad, si cumplen las demás condiciones de compra. |
| Suma 901 | Se conserva el carrito para corregirlo. No se envía, divide ni recorta el pedido. |
| Límite reducido | Los pedidos emitidos se pueden recuperar. Los nuevos necesitan respetar el valor vigente aunque la pestaña haya quedado abierta. |
| Carta digital | Conserva 25 renglones y 100 unidades. |

El máximo reduce el volumen de cada pedido. Los controles de frecuencia, identidad y validación de compra siguen siendo necesarios. El límite no garantiza por sí solo la prevención del fraude.

### Reposición y recompra

- La lista permanente sigue admitiendo 100 configuraciones guardadas. Cada cantidad habitual admite de 1 a 900. El límite de la tienda se aplica al carrito combinado. Un cambio temporal no reescribe la lista.
- **Mi lista de reposición** completa lo que falta. Con 4 y objetivo 6 agrega 2. Con 8 y objetivo 6 conserva las 8. Con 899 unidades más dos nuevas en una tienda de 900 se avisa que sobra una. No se altera la selección ni se envía el pedido.
- **Volver a pedir** conserva su lógica de combinación. El historial sigue siendo legible si baja el límite. Para guardar un pedido habitual o confirmar una compra deben cumplirse las condiciones vigentes.
- Precios, promociones por cantidad y adicionales se recalculan con las cantidades agrupadas por producto, opciones y notas. El stock se comprueba por producto cuando corresponde. No cambia el mínimo de las reglas promocionales.

### Pedidos extensos

Hay atajos para ir al resumen del carrito y a los datos del comprador. El comprobante conserva el detalle aunque se abra WhatsApp con un resumen. En ese caso el comercio busca el número en **Pedidos**. El enlace para tomar el pedido conserva la regla vigente de vendedor asignado. El panel carga las opciones por relación y comprueba el total de renglones antes de presentar el pedido para preparar e imprimir.

Si el navegador se queda sin espacio se muestra una advertencia. El carrito se conserva en memoria por tienda y canal mientras dure la pestaña. Para pestañas anteriores las cantidades grandes se escriben en fragmentos compatibles de 100 y se consolidan al leer antes de calcular precios. El comprobante extenso viaja temporalmente en memoria con una referencia por tienda, canal y navegación. Para recargar se usa la recuperación del servidor.

## Contrato y despliegue

1. Verificar SHA de base, compatibilidad de los recursos anteriores y respaldo antes de migrar. Ensayar sobre un clon con esquema equivalente. La migración comprueba que cada tramo de las funciones de origen coincida exactamente una vez.
2. Aplicar `202612250001_store_cart_capacity.sql` en su propia transacción. Crea la configuración opcional y amplía restricciones con `NOT VALID`. Confirmar la transacción antes de iniciar `202612250002_validate_store_cart_capacity.sql` en otra transacción. El tiempo de espera por locks es 500 ms. Ante contención interrumpir, comprobar el estado y reintentar solo la migración pendiente. Verificar las tres restricciones validadas.
3. Desplegar las funciones `create-order`, `create-payment`, `recover-order` y `store-account` con sus dependencias compartidas antes del frontend. La validación transaccional rige sobre los clientes anteriores. La carta conserva sus límites. El sobre de checkout está acotado a 3 MiB en Edge y 4 MiB en JSONB para tienda. El canal de cuenta admite 1,5 MiB. Una solicitud malformada o fuera de esos límites se rechaza íntegramente.
4. Verificar en entorno controlado los límites efectivos del gateway, tiempos de consulta, tamaño de respuesta, impresión, recuperación, descuentos, reservas, rechazo y reconciliación de pagos de prueba. No hacer cobros ni enviar mensajes para validar. Los resultados locales no acreditan el servicio externo.
5. Verificar el inventario `build/previous-assets.sha256` contra la versión que efectivamente esté publicada antes de construir. Preparar la compilación de producción, comprobar integridad de recursos nuevos y retenidos antes de asignar el dominio. Hacer el primer recorrido con un comercio de prueba. No configurar automáticamente tiendas reales.

El ajuste se lee con `get_store_cart_limit`. La escritura `set_store_cart_limit` exige rol administrador local, registra el cambio y actualiza la revisión de catálogo. La ausencia de valor o un reinicio explícito a nulo equivale a 100. La validación dentro de la transacción usa la configuración vigente después de verificar reintentos, antes de numerar o reservar. El límite técnico de 900 elementos protege la entrada y permite cualquier combinación válida porque cada elemento aporta al menos una unidad.

## Pruebas y reversión

- En entorno aislado ejecutar las suites de aplicación, Edge y SQL, incluidas `044_store_cart_capacity.sql`, `e2e/catalog-stock-store.spec.ts`, `e2e/replenishment.spec.ts`, checkout, stock y pedidos. Probar en móvil y escritorio 1, 26 referencias, 100, 101, 300, 899 + 1, 900 y 901 unidades, combinaciones repetidas, dos comercios, usuarios sin permiso y cambios simultáneos.
- Comprobar que las solicitudes rechazadas no consumen numeración, no generan reservas, pagos ni pedidos duplicados, y que la recuperación sigue disponible después de reducir el máximo.
- Para contener un incidente de volumen volver al valor anterior por comercio. Volver a 100 mantiene la posibilidad de comprar más de 25 referencias en tienda. Si se requiere volver a la experiencia anterior, retirar el frontend nuevo con una compilación que conserve los recursos de ambas versiones. Mantener las migraciones, Edge y la lectura de pedidos grandes compatibles con carritos, recibos e intentos pendientes. Restaurar el tope de 25 requeriría un cambio explícito del servidor. No estrechar restricciones ni restaurar datos de ventas.
