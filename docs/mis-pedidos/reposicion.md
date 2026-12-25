# Mi lista de reposición

## Para activar en un comercio

1. Con la tienda publicada, abrí **Tienda online** en el panel y elegí **Publicación y pedidos**. Se necesita una membresía activa de administrador en ese comercio.
2. En **Mis pedidos**, elegí **Habilitar Mis pedidos**. Esto habilita el acceso opcional por correo y el guardado de las compras con sesión.
3. En **Mi lista de reposición**, elegí **Habilitar Mi lista de reposición**. Esperá el indicador de estado que confirma el guardado. Volvé a abrir la tienda.
4. Para ocultarla elegí **Deshabilitar Mi lista de reposición**. El servidor corta el acceso inmediatamente. Una pestaña de tienda abierta comprueba el estado al volver a tener foco y cada 30 segundos en primer plano. Las pestañas compatibles del mismo navegador también reciben un aviso al cambiar la opción. Las listas se conservan y siguen disponibles al reactivar. Mis pedidos y el carrito siguen funcionando.
5. Si deshabilitás **Mis pedidos**, se cierran las sesiones de esa tienda y se apaga la lista. Volver a activar la cuenta deja la lista apagada hasta tu confirmación.

Cada cambio queda registrado en la auditoría del comercio. Un operador de pedidos y una cuenta de plataforma sin membresía administrativa de la tienda carecen de este permiso. Los comercios existentes y los nuevos empiezan con ambas opciones apagadas.

## Para hacer la compra

- Entrá en **Mi lista** desde la tienda o elegí **Guardar en mi lista** en una ficha. Verificá el correo en esa tienda. Al volver en otro dispositivo, pedí otro código con la misma dirección. El teléfono para WhatsApp sigue siendo un dato de contacto.
- En **Editar lista**, buscá productos, traelos del historial o de un pedido habitual. **Guardar cambios** modifica la lista para las próximas veces. Guardá hasta 100 combinaciones de productos y opciones. Los habituales con nombre permanecen separados.
- Cada visita empieza sin productos marcados. Usá el buscador y las categorías. Las cantidades de esta compra son temporales. Los cambios guardados en tu lista se ven en los otros dispositivos. Lo que marcás para esta semana queda en la vista actual.
- **Revisar carrito** muestra lo que falta para llegar a la cantidad deseada en cada presentación. Si tenés 4 y pedís 6, se agregan 2. Si tenés 8, quedan las 8. Las unidades con aclaraciones también cuentan para llegar a la meta. Sus renglones se conservan por separado y las ofertas se calculan por renglón. Revisá el precio por cantidad y el subtotal nuevo, que puede incluir cambios en las unidades anteriores.
- Un producto agotado, retirado o con opciones inválidas sigue en la lista para que lo revises. Sin control de stock la tienda muestra la disponibilidad publicada. Cada tienda elige un máximo total de unidades por pedido entre 1 y 900 (100 inicialmente). Para revisar se suman las unidades que ya tenés y las que faltan para completar la selección. Si superás el máximo, ajustá la selección o el carrito sin borrar tu lista. El límite de 100 configuraciones guardadas se aplica solo a la plantilla.
- Confirmá el agregado y continuá por el carrito habitual. Agregar a la lista o al carrito nunca envía el pedido ni reserva unidades. Envío y ajustes por forma de pago se aplican al finalizar. Comprar como invitado sigue disponible.

## Contrato de operación y vuelta atrás

Las migraciones son acumulativas. Aplicar primero `20261213232012_store_customer_accounts` y después `202612240001_store_replenishment` en una transacción con espera de bloqueos acotada. Verificar copia restaurable, versión activa y compatibilidad de la confirmación de pedidos anteriores antes del cambio. Conservar los recursos inmutables de la interfaz anterior.

Desplegar las funciones desde el [paquete verificado](correo-transaccional.md). El acceso usa la sesión de comprador verificada del comercio y las tablas privadas con RLS. La API pública solo consulta habilitación. Las escrituras de configuración exigen la membresía local. La sesión de panel y la de comprador son independientes.

`saveList` recibe una versión esperada y un identificador de solicitud. Los reintentos de la última operación se reconocen y una edición obsoleta se rechaza. `getList` vuelve a consultar artículos, precios y disponibilidad. Al confirmar se envía la propuesta completa sin las notas del comprador para validar versión, pertenencia, condiciones vigentes, límites y stock agrupado. El navegador comprueba el carrito anterior y el estado del checkout justo antes de persistir. La creación del pedido vuelve a validar las condiciones de venta.

Para retirar la lista, deshabilitarla por comercio y verificar que el enlace directo vuelva a la tienda, el servidor deniegue lectura y escritura y Mis pedidos siga accesible. Si falla el acceso, apagar Mis pedidos, conservar las tablas y el soporte de reintentos de pedidos ya iniciados. Para volver a la interfaz de respaldo, conservar también los recursos del candidato y comprobar una pestaña abierta, el carrito y la recuperación del pedido antes y después del cambio. Evitar restaurar la base sobre ventas posteriores.

Antes de abrir a clientes, verificar el correo transaccional, sus límites y la retención de vistas previas. En pruebas, aislar destinatarios y bloquear pedidos externos. No incorporar casillas, códigos, tokens, teléfonos, sesiones ni compras reales a informes, pruebas automatizadas o capturas.
