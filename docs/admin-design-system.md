# Mozzi Comercio: identidad y experiencia administrativa

Dirección elegida por el usuario: sobria y limpia, fondos claros, tipografía cuidada y naranja como acento. La identidad de Mozzi acompaña la gestión; cada comercio conserva su propia marca pública.

## Auditoría y decisiones

Revisión heurística de las vistas y sus componentes, seguida de comprobación en navegador con datos sintéticos. No es un estudio con usuarios reales.

| Área | Hallazgo | Decisión |
| --- | --- | --- |
| Navegación | Muchas opciones permanentes y una columna oscura de gran peso | Cinco tareas principales. Catálogo y configuración secundaria agrupados. Comercio y cuenta siempre identificables. |
| Inicio | Estados, importes, correcciones e informes compiten con la tarea diaria | Resumen breve, accesos útiles y detalle del día a pedido. Los importes no se presentan como pagos acreditados. |
| Productos | Fotografías grandes y tres botones coloreados por producto dificultan comparar | Listado con miniaturas, precio, estado y acciones secundarias agrupadas. |
| Editor | Código, promociones, extras y orden mezclados con los campos esenciales | Nombre, categoría, precio, stock y foto primero. Promociones, adicionales y organización se despliegan cuando hacen falta. |
| Pedidos | Estado duplicado y acciones ocasionales con mucho peso | Estado operativo y pago diferenciados. Contacto y preparación accesibles; trazabilidad y operaciones excepcionales agrupadas. |
| Stock | Explicaciones extensas, movimientos y conteos visibles a la vez | Consulta y edición directa como tarea principal. Herramientas y registros secundarios desplegables. |
| Alta de comercios | Datos opcionales y montos en centavos vuelven técnica una tarea comercial | Identidad y administrador primero. Opciones plegadas; importes en la moneda elegida, convertidos al enviar. |
| Pagos | Instrucciones y datos de conexión dominan la vista | Estado y acción contextual visibles. Información de conexión y ayuda bajo demanda. |
| Publicación | QR grandes y controles duplicados | Links compactos, QR al solicitarlos y una pantalla específica para publicar la tienda. Guardar datos generales no sobrescribe la publicación. |
| Lenguaje | Detalles de implementación en textos dirigidos al comercio | Instrucciones orientadas a tareas. Detalles de permisos, almacenamiento y servidor fuera de la navegación habitual. |

## Identidad visual

El componente `src/components/MozziBrand.tsx` conserva el nombre accesible «Mozzi Comercio» y las imágenes originales de `public/brand/`. La variante `surface="dark"` usa la firma clara sobre fondos oscuros, como la barra lateral y el encabezado de plataforma. La portada sigue abriendo Tienda por defecto y permite elegir Menú.

La paleta compartida de Mozzi se carga en portada, acceso y administración. Las reglas del panel se limitan a sus clases. Los contenedores de navegación y los controles tienen sus propias hojas de estilo para que la carga de una sección secundaria no determine cómo se ve la anterior.

| Variable del panel | Valor | Uso |
| --- | --- | --- |
| `--admin-ink` | `#161A25` | Títulos y contenido principal |
| `--admin-muted` | `#51596B` | Ayuda, descripciones y metadatos |
| `--admin-canvas` | `#F5F6FA` | Área de trabajo |
| `--admin-surface` | `#FFFFFF` | Formularios y listas |
| `--admin-border` | `#DADDE4` | Divisiones |
| `--admin-accent` | `#B83706` | Acciones con texto claro |
| `--admin-accent-strong` | `#932B04` | Enlaces y foco sobre superficies claras |
| `--admin-accent-soft` | `#FFF0E6` | Fondos de énfasis |
| `--admin-signal` | `#FF7837` | Detalles de marca y énfasis sobre fondos oscuros |

Las superficies principales del panel usan un radio de 16 px en un área de trabajo de hasta 1440 px. El acento oscuro permite usar texto claro en las acciones. En la navegación oscura, la opción activa combina un fondo naranja brillante con tinta oscura.

## Identidad por comercio

`CommerceProviders` carga `src/app/commerce-theme.css` en las rutas públicas. El catálogo y el menú reciben `--brand` y `--brand-secondary`. La compra en tienda recibe `--store-brand` y `--store-accent`. La hoja compartida los traduce a `--commerce-primary` y `--commerce-secondary` en la raíz de la página actual. Las variables derivadas `--commerce-action` y `--commerce-highlight` adaptan la luminosidad al texto del botón. Cada canal aplica sus superficies y su variante oscura según las preferencias del dispositivo.

Una confirmación sin marca en caché y el retorno de pago usan tonos neutros. No se persiste un tema global. El diálogo de producto es compartido. Sus variantes visuales deben permanecer dentro del canal correspondiente.

La vidriera usa desplazamiento horizontal nativo. La animación progresiva se aplica cuando el navegador admite `view(inline)` y el usuario permite movimiento. En los demás casos conserva las mismas tarjetas, controles y precios.

## Reglas de interacción

- Una acción principal por contexto. Funciones secundarias accesibles por nombre, sin iconos ambiguos como único indicio.
- El stock expresa el total; sus reservas y reintentos conservan las reglas existentes.
- En celular, cada fila de stock reúne nombre, código, total, reservado, disponible y edición sin desplazamiento horizontal.
- Un pedido pagado sigue teniendo un estado operativo independiente. Cancelar no equivale a reintegrar dinero.
- Los mensajes de error, los intentos pendientes y los campos esenciales permanecen visibles. Los detalles avanzados pueden abrirse con teclado.
- El panel móvil bloquea el fondo al abrir la navegación, contiene el foco, permite Escape y restaura el foco al cerrar.
- El menú oculto no participa de la navegación por teclado. Se respeta la preferencia de movimiento reducido.
- Los estilos administrativos viven bajo `.admin-app`; no cambian colores ni presentación de las tiendas de los comercios.

## Verificación

Pruebas de regresión de formularios, permisos de navegación, carga directa de stock, publicación independiente y recuperación. Recorridos Chromium en escritorio y móvil con comprobación de desbordes, navegación por teclado, despliegue de opciones y lectura de estados. Se revisaron capturas de Inicio, Productos, editor, variantes, Stock, Pedidos, pagos, tienda, configuración, acceso, Control central y sus vistas secundarias. Los recorridos usan datos sintéticos; las pruebas que crean pedidos reales requieren activación explícita y no forman parte de este pase visual.
