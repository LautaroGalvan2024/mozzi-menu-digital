# Reportes de entregas

La sección **Reportes** del panel muestra las entregas del comercio seleccionado y los pedidos que el equipo puede atender ahora. Se accede desde el menú principal con los mismos permisos de Pedidos.

## Cómo leer las cifras

| Indicador | Criterio |
| --- | --- |
| Período | Últimos 7 o 30 días de calendario, incluido el día en curso, o un rango personalizado de hasta 366 días. Ambos extremos son inclusivos en la zona horaria del comercio. El período anterior termina el día previo al inicio y tiene igual cantidad de días locales. |
| Entregas vigentes | Se cuentan envíos y retiros completados por su fecha de entrega registrada (`completed_at`). Cada operación comercial se identifica por el pedido raíz o por el propio pedido. Se excluyen las entregas corregidas o devueltas. Un reemplazo entra al entregarse, en su propia fecha. |
| Importe entregado | Suma del total registrado de esas entregas, con sus ajustes y costo de envío. Expresa el valor del pedido entregado. Para conocer lo cobrado hay que consultar el pago. Si aparecen varias monedas, se elige la moneda del importe y del gráfico. |
| Ticket promedio | Importe dividido por las entregas vigentes en la misma moneda, redondeado a centavos. Sin entregas se muestra una raya. La cantidad general de entregas incluye todas las monedas. |
| Comparación | Cada tarjeta muestra el valor anterior. Solo se calcula la variación porcentual si existe una base anterior distinta de cero. |
| Evolución | Importe por día hasta 31 días. Para períodos mayores se agrupa en intervalos consecutivos de siete días desde el inicio, con el último intervalo acotado al fin del período. El desglose accesible presenta cada importe exacto. |
| Productos más entregados | Suma de las unidades de las líneas de los mismos pedidos. Se agrupan por producto o por SKU histórico si falta el identificador. Se muestra el nombre, la variante y el SKU guardados en el pedido más reciente del período. Se ordenan hasta diez productos y se muestran inicialmente cinco. |

Una devolución completa posterior quita la entrega de los totales históricos vigentes. Por ejemplo, si se devuelve una entrega de $100.000 y el reemplazo de $90.000 llega el jueves, la semana registra una entrega de $90.000 el jueves. El historial de ambas sigue disponible en Pedidos.

## Por atender

El atajo de la cabecera lleva a la lista de situación actual desde cualquier período. Incluye pendientes de aceptación que se pueden atender y pedidos aceptados que esperan entrega o retiro. Para checkout en línea se exige pago aprobado. Se excluyen los pedidos terminales y las solicitudes que ya expiraron.

**Para coordinar hoy** reúne primero las estimaciones pasadas y luego las de hoy. **Próximas entregas** muestra fechas futuras y **Sin fecha estimada** agrupa los pedidos que carecen de una. Cada fila abre el detalle existente. La fecha que guarda Mozzi es una estimación automática pendiente de confirmación comercial. Por eso se muestra «Estimación pasada» cuando corresponde. Cada grupo tiene páginas de diez pedidos.

El enlace **Reservas para revisar** aparece con el control de stock activo y abre el filtro existente de Pedidos. Los importes y el ranking funcionan también sin control de stock.

## Capturas con datos ficticios

[Ver escritorio](desktop.png) · [Ver celular](mobile.png)

La captura de escritorio usa una ventana de 1440 × 1040 y la de celular, una de 390 × 844. Las imágenes incluyen la página completa.

## Pruebas ejecutadas

| Prueba | Resultado |
| --- | --- |
| PostgreSQL 17.11 aislado, suite completa con pgTAP | 38 suites y 1.611 aserciones aprobadas. Las 25 específicas de Reportes cubren cambio de horario, límites de fechas, período vacío, correcciones, devoluciones, reemplazo, distintas monedas, productos, paginación y permisos entre comercios. |
| Playwright local, Chromium, `e2e/delivery-reports.spec.ts` | 9 recorridos aprobados con respuestas ficticias de Supabase. Cubren navegación, tamaños de pantalla, fechas, cambio de comercio, comercio sin stock, permisos, acceso al detalle, recuperación ante error y lectura accesible del gráfico. |
| Vitest | 663 pruebas de la suite existente y 4 pruebas específicas de calendario, ticket promedio y precisión monetaria aprobadas. |
| Compilación, tipos, lint, presupuestos de tamaño y control estático de seguridad | Aprobados. |
| Pruebas operativas de Node | 14 aprobadas. |

Las pruebas SQL ejercitan las funciones reales con usuarios y pedidos ficticios. Las pruebas de navegador comprueban la interacción sin modificar pedidos o inventario.
